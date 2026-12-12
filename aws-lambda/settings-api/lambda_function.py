import json
import math
import hmac
import hashlib
import time
import uuid
import os
import urllib.request
import urllib.error
from datetime import date, datetime, timezone, timedelta
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

dynamodb = boto3.resource("dynamodb")
table = dynamodb.Table("btc-dca-settings")
history_table = dynamodb.Table("btc-dca-history")
ssm = boto3.client("ssm")

GMO_API_CREDENTIALS_PARAMETER = os.environ.get(
    "GMO_API_CREDENTIALS_PARAMETER", "/gmo-btc-dca/prod/gmo-api-credentials"
)
AUTHORIZED_USER_SUB = os.environ.get("AUTHORIZED_USER_SUB", "").strip()

HEADERS = {
    "Access-Control-Allow-Origin": os.environ.get("ALLOWED_ORIGIN", "http://localhost:3000"),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
}

GMO_PRIVATE = "https://api.coin.z.com/private"
GMO_PUBLIC = "https://api.coin.z.com/public"

JST = timezone(timedelta(hours=9))

USER_ID = "user1"
DEFAULT_REMINDER_DAYS = (3, 1)
SETTING_FIELDS = {"amount", "frequency", "scheduleDay", "scheduleTime", "bonusDays"}

FREQ_LABEL = {"daily": "毎日", "weekly": "毎週", "monthly": "毎月"}
WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"]


def _get_secure_parameter(name):
    try:
        return ssm.get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"]
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") == "ParameterNotFound":
            return None
        raise


def _load_api_credentials(item):
    """SSMを優先し、未移行の場合だけDynamoDBの旧フィールドを読む。"""
    value = _get_secure_parameter(GMO_API_CREDENTIALS_PARAMETER)
    if value:
        try:
            credentials = json.loads(value)
            api_key = credentials["apiKey"]
            api_secret = credentials["apiSecret"]
        except (json.JSONDecodeError, KeyError, TypeError):
            raise RuntimeError("SSMのGMO API認証情報の形式が正しくありません")
        if not api_key or not api_secret:
            raise RuntimeError("SSMのGMO API認証情報が不足しています")
        return api_key, api_secret, "ssm"

    legacy_key = item.get("apiKey")
    legacy_secret = item.get("apiSecret")
    if legacy_key and legacy_secret:
        return legacy_key, legacy_secret, "dynamodb"
    return None, None, None


def _put_api_credentials(api_key, api_secret):
    ssm.put_parameter(
        Name=GMO_API_CREDENTIALS_PARAMETER,
        Value=json.dumps({"apiKey": api_key, "apiSecret": api_secret}),
        Type="SecureString",
        Tier="Standard",
        Overwrite=True,
    )


def _public_settings(item, api_configured):
    public = {
        key: value
        for key, value in item.items()
        if key not in {"apiKey", "apiSecret"}
    }
    public["bonusDays"] = item.get("bonusDays", [])
    public["balanceReminderDays"] = item.get("balanceReminderDays", DEFAULT_REMINDER_DAYS)
    public["paused"] = item.get("paused", False)
    public["apiConfigured"] = api_configured
    return public


def decimal_to_num(obj):
    if isinstance(obj, Decimal):
        return int(obj) if obj == int(obj) else float(obj)
    raise TypeError


def _json_response(status, body):
    return {
        "statusCode": status,
        "headers": HEADERS,
        "body": json.dumps(body, default=decimal_to_num),
    }


def _request_user_sub(event):
    claims = event
    for key in ("requestContext", "authorizer", "claims"):
        claims = claims.get(key)
        if not isinstance(claims, dict):
            return None
    return claims.get("sub")


def _is_authorized_user(event):
    # Missing deployment configuration must never disable the single-user restriction.
    return bool(AUTHORIZED_USER_SUB) and _request_user_sub(event) == AUTHORIZED_USER_SUB


def _integer(value, label):
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{label}は整数で指定してください")
    return value


def _validate_bonuses(rows, amount, frequency, schedule_day):
    if not isinstance(rows, list):
        raise ValueError("ボーナス日は配列で指定してください")
    bonuses = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"date", "amount"}:
            raise ValueError("ボーナス日の月日と追加金額を指定してください")
        key = row["date"]
        try:
            # Leap year permits February 29. Only an exact MM-DD match runs.
            target = date.fromisoformat(f"2000-{key}")
            if key != target.isoformat()[5:]:
                raise ValueError
        except ValueError:
            raise ValueError("ボーナス日は実在する月日をMM-DD形式で指定してください") from None
        if key in seen:
            raise ValueError("同じボーナス日は複数登録できません")
        seen.add(key)
        value = row["amount"]
        extra = _integer(decimal_to_num(value) if isinstance(value, Decimal) else value, "追加金額")
        if not 1000 <= extra <= 500000:
            raise ValueError("追加金額は1,000〜500,000円で指定してください")
        # A weekly plan can coincide with this date in a future year.
        if (frequency != "monthly" or target.day == schedule_day) and amount + extra > 500000:
            raise ValueError("通常分と追加分が重なる日の合計は500,000円以下にしてください")
        bonuses.append({"date": key, "amount": extra})
    return sorted(bonuses, key=lambda row: row["date"])


def _validated_settings_patch(body, existing):
    """Validate a complete prospective schedule whenever a setting is changed."""
    if not isinstance(body, dict):
        raise ValueError("JSONオブジェクトを指定してください")
    if not (SETTING_FIELDS & body.keys()):
        return {}

    # DynamoDB returns integral numbers as Decimal. Keep JSON input validation strict.
    candidate = {
        key: decimal_to_num(value) if isinstance(value, Decimal) else value
        for key, value in existing.items() if key in SETTING_FIELDS
    }
    candidate.update({key: body.get(key) for key in SETTING_FIELDS if key in body})

    amount = _integer(candidate.get("amount"), "積立金額")
    if not 1000 <= amount <= 500000:
        raise ValueError("積立金額は1,000円以上500,000円以下にしてください")

    frequency = candidate.get("frequency")
    if frequency not in {"daily", "weekly", "monthly"}:
        raise ValueError("積立頻度はdaily、weekly、monthlyのいずれかにしてください")

    schedule_time = _integer(candidate.get("scheduleTime"), "積立時間")
    if not 0 <= schedule_time <= 23:
        raise ValueError("積立時間は0〜23で指定してください")

    schedule_day = candidate.get("scheduleDay")
    if frequency == "daily":
        schedule_day = None
    else:
        schedule_day = _integer(schedule_day, "積立日")
        upper = 7 if frequency == "weekly" else 28
        if not 1 <= schedule_day <= upper:
            raise ValueError(f"積立日は1〜{upper}で指定してください")

    return {
        "amount": amount,
        "frequency": frequency,
        "scheduleDay": schedule_day,
        "scheduleTime": schedule_time,
        "bonusDays": _validate_bonuses(candidate.get("bonusDays", []), amount, frequency, schedule_day),
    }


def _http_get_json(url, headers=None, timeout=10):
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode("utf-8"))


def _sign(secret, timestamp, method, path, body=""):
    text = f"{timestamp}{method}{path}{body}"
    return hmac.new(
        secret.encode("ascii"), text.encode("ascii"), hashlib.sha256
    ).hexdigest()


def _private_get(api_key, api_secret, path):
    timestamp = f"{int(time.time() * 1000)}"
    sign = _sign(api_secret, timestamp, "GET", path)
    headers = {
        "API-KEY": api_key,
        "API-TIMESTAMP": timestamp,
        "API-SIGN": sign,
    }
    data = _http_get_json(GMO_PRIVATE + path, headers=headers, timeout=3)
    if data.get("status") != 0:
        raise RuntimeError(f"GMO account API error: {data.get('messages')}")
    return data.get("data")


def _fetch_assets(api_key, api_secret):
    return _private_get(api_key, api_secret, "/v1/account/assets") or []


def _spot_buying_power(api_key, api_secret):
    # A missing permission or an unavailable margin API must not hide assets.
    try:
        data = _private_get(api_key, api_secret, "/v1/account/margin") or {}
        value = float(data.get("availableAmountForSpot", data.get("availableAmount")))
        return value if math.isfinite(value) else None
    except Exception:
        return None


def _fetch_btc_price():
    data = _http_get_json(f"{GMO_PUBLIC}/v1/ticker?symbol=BTC", timeout=3)
    if data.get("status") != 0 or not data.get("data"):
        raise RuntimeError("BTC価格の取得に失敗しました")
    return float(data["data"][0]["last"])


def _handle_balance():
    item = table.get_item(Key={"userId": USER_ID}, ConsistentRead=True).get("Item") or {}
    try:
        api_key, api_secret, _ = _load_api_credentials(item)
    except Exception as e:
        return _json_response(502, {"configured": False, "message": f"認証情報の取得エラー: {e}"})

    # 公開ティッカーは認証不要なので API キー有無に関わらず取得を試みる
    try:
        rate = _fetch_btc_price()
    except Exception:
        rate = None

    if not api_key or not api_secret:
        return _json_response(200, {"configured": False, "btcJpyRate": rate})

    try:
        assets = _fetch_assets(api_key, api_secret)
    except urllib.error.HTTPError as e:
        return _json_response(502, {"configured": True, "btcJpyRate": rate, "message": f"GMOコインAPIエラー ({e.code})"})
    except Exception as e:
        return _json_response(502, {"configured": True, "btcJpyRate": rate, "message": str(e)})

    jpy = 0.0
    btc = 0.0
    for a in assets:
        sym = a.get("symbol")
        try:
            amt = float(a.get("amount", "0"))
        except (TypeError, ValueError):
            amt = 0.0
        if sym == "JPY":
            jpy = amt
        elif sym == "BTC":
            btc = amt

    return _json_response(200, {
        "configured": True,
        "jpy": jpy,
        "buyingPower": _spot_buying_power(api_key, api_secret),
        "btc": btc,
        "btcJpyRate": rate,
        "updatedAt": datetime.utcnow().isoformat() + "Z",
    })


def _fmt_schedule(freq, day):
    if not freq:
        return "—"
    if freq == "daily":
        return "毎日"
    if freq == "weekly":
        try:
            return f"毎週 {WEEKDAYS[int(day) - 1]}曜日"
        except (TypeError, ValueError, IndexError):
            return "毎週"
    if freq == "monthly":
        if day is None:
            return "毎月"
        return f"毎月 {int(day)}日"
    return freq


def _fmt_yen(n):
    try:
        return f"¥{int(n):,}"
    except (TypeError, ValueError):
        return "—"


def _fmt_time(h):
    if h is None:
        return "—"
    try:
        return f"{int(h):02d}:00"
    except (TypeError, ValueError):
        return "—"


def _now_sk(prefix):
    ts = int(time.time() * 1000)
    return f"{ts:013d}#{prefix}#{uuid.uuid4().hex[:6]}"


def _put_history_change(field, before, after):
    sk = _now_sk("change")
    item = {
        "userId": USER_ID,
        "sk": sk,
        "id": sk,
        "type": "change",
        "at": datetime.now(JST).isoformat(timespec="seconds"),
        "field": field,
        "before": before,
        "after": after,
    }
    try:
        history_table.put_item(Item=item)
    except Exception as e:  # noqa: BLE001
        print(f"history put failed ({field}): {e}")


def _diff_and_record(old, new, old_api_configured=False, new_api_configured=False):
    """設定変更を項目単位で履歴に記録する。"""
    if int(old.get("amount") or 0) != int(new.get("amount") or 0):
        _put_history_change("amount", _fmt_yen(old.get("amount")), _fmt_yen(new.get("amount")))

    old_freq = old.get("frequency")
    new_freq = new.get("frequency")
    old_day = old.get("scheduleDay")
    new_day = new.get("scheduleDay")
    if old_freq != new_freq or (new_freq != "daily" and old_day != new_day):
        _put_history_change(
            "schedule",
            _fmt_schedule(old_freq, old_day),
            _fmt_schedule(new_freq, new_day),
        )

    if (old.get("scheduleTime") if old.get("scheduleTime") is not None else None) != (
        new.get("scheduleTime") if new.get("scheduleTime") is not None else None
    ):
        _put_history_change(
            "time",
            _fmt_time(old.get("scheduleTime")),
            _fmt_time(new.get("scheduleTime")),
        )

    if old.get("bonusDays", []) != new.get("bonusDays", []):
        def describe(rows):
            return "、".join(f"{r['date'].replace('-', '/')} {_fmt_yen(r['amount'])}" for r in rows) or "なし"

        _put_history_change("bonusDays", describe(old.get("bonusDays", [])), describe(new["bonusDays"]))

    if old_api_configured != new_api_configured:
        _put_history_change(
            "api",
            "設定済み" if old_api_configured else "未設定",
            "設定済み" if new_api_configured else "未設定",
        )


def _handle_history(cursor=None):
    kwargs = {}
    if cursor is not None:
        if not isinstance(cursor, str) or not cursor or len(cursor.encode()) > 1024:
            return _json_response(400, {"message": "履歴の開始位置が不正です"})
        kwargs["ExclusiveStartKey"] = {"userId": USER_ID, "sk": cursor}
    try:
        resp = history_table.query(
            KeyConditionExpression=Key("userId").eq(USER_ID),
            ScanIndexForward=False,
            Limit=200,
            **kwargs,
        )
    except Exception as e:  # noqa: BLE001
        return _json_response(502, {"message": f"履歴取得エラー: {e}"})

    items = []
    for it in resp.get("Items", []):
        # Older versions recorded simulations as successful real purchases.
        if it.get("type") == "purchase" and it.get("orderId") == "DRY_RUN":
            continue
        row = {
            "id": it.get("id") or it.get("sk"),
            "type": it.get("type"),
            "at": it.get("at"),
        }
        t = it.get("type")
        if t == "purchase":
            row.update({
                "status": it.get("status"),
                "amount": it.get("amount"),
                "btc": it.get("btc"),
                "rate": it.get("rate"),
                "fee": it.get("fee"),
                "orderId": it.get("orderId"),
                "requestedAmount": it.get("requestedAmount"),
                "bonusAmount": it.get("bonusAmount"),
                "reason": it.get("reason"),
            })
        elif t == "change":
            row.update({
                "field": it.get("field"),
                "before": it.get("before"),
                "after": it.get("after"),
            })
        items.append(row)

    return _json_response(200, {
        "items": items,
        "nextCursor": (resp.get("LastEvaluatedKey") or {}).get("sk"),
    })


def _save_settings(item, existing):
    # Concurrent schedule/credential saves must never undo a pause.
    options = {"ConditionExpression": "attribute_not_exists(#revision)",
               "ExpressionAttributeNames": {"#revision": "revision"}}
    if "revision" in existing:
        options.update(ConditionExpression="#revision = :old",
                       ExpressionAttributeValues={":old": existing["revision"]})
    item["revision"] = uuid.uuid4().hex
    try:
        table.put_item(Item=item, **options)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return _json_response(409, {"message": "設定が変更されました。再読み込みしてください"})
        return _json_response(502, {"message": "設定を保存できませんでした"})
    return None


def _set_reminders(body, existing):
    days = body["balanceReminderDays"]
    if (set(body) != {"balanceReminderDays"} or not isinstance(days, list)
            or any(type(day) is not int or day not in DEFAULT_REMINDER_DAYS for day in days)
            or len(set(days)) != len(days)):
        return _json_response(400, {"message": "通知日は3日前と前日から選択してください"})

    def describe(values):
        return "・".join("3日前" if day == 3 else "前日" for day in values) or "オフ"

    previous = list(existing.get("balanceReminderDays", DEFAULT_REMINDER_DAYS))
    selected = sorted(days, reverse=True)
    item = existing
    if previous != selected:
        item = {**existing, "userId": USER_ID, "balanceReminderDays": selected}
        error = _save_settings(item, existing)
        if error:
            return error
        _put_history_change("balanceReminderDays", describe(previous), describe(selected))
    return _json_response(200, {"balanceReminderDays": selected, "revision": item.get("revision")})


def _set_paused(body, existing):
    if set(body) != {"paused"} or not isinstance(body["paused"], bool):
        return _json_response(400, {"message": "pausedには真偽値のみ指定してください"})
    paused = body["paused"]
    item = existing
    if existing.get("paused", False) != paused:
        # Do not require a working GMO connection or SSM access to pause.
        item = {**existing, "userId": USER_ID, "paused": paused}
        error = _save_settings(item, existing)
        if error:
            return error
        before, after = ("稼働中", "一時停止中") if paused else ("一時停止中", "稼働中")
        _put_history_change("paused", before, after)
    return _json_response(200, {"paused": paused, "revision": item.get("revision")})


def lambda_handler(event, context):
    method = event.get("httpMethod", "")
    path = event.get("resource") or event.get("path", "")

    if method == "OPTIONS":
        return {"statusCode": 200, "headers": HEADERS, "body": ""}

    if not _is_authorized_user(event):
        return _json_response(403, {"message": "このユーザーにはアクセス権がありません"})

    if path.endswith("/balance"):
        if method == "GET":
            return _handle_balance()
        return _json_response(405, {"message": "Method Not Allowed"})

    if path.endswith("/history"):
        if method == "GET":
            return _handle_history((event.get("queryStringParameters") or {}).get("cursor"))
        return _json_response(405, {"message": "Method Not Allowed"})

    if method == "GET":
        response = table.get_item(Key={"userId": USER_ID}, ConsistentRead=True)
        item = response.get("Item", {})
        try:
            api_key, api_secret, _ = _load_api_credentials(item)
        except Exception as e:
            return _json_response(502, {"message": f"認証情報の取得エラー: {e}"})
        return _json_response(200, _public_settings(item, bool(api_key and api_secret)))

    if method == "POST":
        try:
            body = json.loads(event.get("body") or "{}")
        except json.JSONDecodeError:
            return _json_response(400, {"message": "JSON形式が正しくありません"})

        if not isinstance(body, dict):
            return _json_response(400, {"message": "JSONオブジェクトを指定してください"})

        existing = table.get_item(Key={"userId": USER_ID}, ConsistentRead=True).get("Item") or {}
        # Do not resume or overwrite a different plan from the one reviewed.
        if "balanceReminderDays" in body and "revision" not in body:
            return _json_response(400, {"message": "設定を再読み込みしてください"})
        expected = body.pop("revision", existing.get("revision"))
        if expected != existing.get("revision"):
            return _json_response(409, {"message": "設定が変更されました。再読み込みしてください"})
        if "paused" in body:
            return _set_paused(body, existing)
        if "balanceReminderDays" in body:
            return _set_reminders(body, existing)
        try:
            settings_patch = _validated_settings_patch(body, existing)
        except ValueError as e:
            return _json_response(400, {"message": str(e)})
        try:
            old_key, old_secret, credential_source = _load_api_credentials(existing)
        except Exception as e:
            return _json_response(502, {"message": f"認証情報の取得エラー: {e}"})

        new_key = str(body.get("apiKey") or "").strip()
        new_secret = str(body.get("apiSecret") or "").strip()
        if bool(new_key) != bool(new_secret):
            return _json_response(400, {"message": "APIキーとAPIシークレットを両方入力してください"})

        try:
            if new_key and new_secret:
                try:
                    _fetch_assets(new_key, new_secret)
                except Exception as e:
                    return _json_response(400, {"message": f"GMO API認証情報を確認できませんでした: {e}"})
                _put_api_credentials(new_key, new_secret)
                final_key, final_secret = new_key, new_secret
            elif credential_source == "dynamodb":
                # 旧DynamoDB値を初回の設定保存時にSecureStringへ移行する。
                _put_api_credentials(old_key, old_secret)
                final_key, final_secret = old_key, old_secret
            else:
                final_key, final_secret = old_key, old_secret
        except Exception as e:
            return _json_response(502, {"message": f"認証情報の保存エラー: {e}"})

        item = {
            key: value
            for key, value in existing.items()
            if key not in {"apiKey", "apiSecret"}
        }
        item["userId"] = USER_ID
        for key, val in settings_patch.items():
            if val is None:
                item.pop(key, None)
            else:
                item[key] = val

        error = _save_settings(item, existing)
        if error:
            return error

        new_api_configured = bool(final_key and final_secret)
        try:
            _diff_and_record(
                existing,
                item,
                old_api_configured=bool(old_key and old_secret),
                new_api_configured=new_api_configured,
            )
        except Exception as e:  # noqa: BLE001
            print(f"diff record failed: {e}")
        return _json_response(200, {
            "message": "saved",
            "bonusDays": item.get("bonusDays", []),
            "revision": item["revision"],
            "paused": item.get("paused", False),
            "apiConfigured": new_api_configured,
        })

    return _json_response(405, {"message": "Method Not Allowed"})
