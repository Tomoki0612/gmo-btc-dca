import { useEffect, useRef, useState } from 'react';
import { Authenticator, ThemeProvider, createTheme } from '@aws-amplify/ui-react';
import { updatePassword, signOut } from 'aws-amplify/auth';
import { I18n } from 'aws-amplify/utils';
import '@aws-amplify/ui-react/styles.css';
import './App.css';
import { API_URL, authFetch } from './api';
import { NetworkPage } from './NetworkPage';
import { HomePage } from './HomePage';

export { authFetch } from './api';
export { buildFeeTiers, validateRecommendedFees } from './NetworkPage';

I18n.putVocabulariesForLanguage('ja', {
  'Sign In': 'ログイン',
  'Sign in': 'ログイン',
  'Forgot your password?': 'パスワードをお忘れですか？',
  'Reset Password': 'パスワードをリセット',
  'Email': 'メールアドレス',
  'Send code': 'コードを送信',
  'Back to Sign In': 'ログイン画面に戻る',
  'Code': '確認コード',
  'New Password': '新しいパスワード',
  'Submit': '送信',
  'Setup TOTP': '認証アプリの登録',
  'Confirm TOTP Code': '認証コードの確認',
  'Confirmation Code': '確認コード',
  'Enter your code': '6桁のコードを入力',
  'Confirm': '確認',
});
I18n.setLanguage('ja');

const theme = createTheme({
  tokens: {
    colors: {
      brand: {
        primary: {
          '10': { value: '#fff3e0' },
          '20': { value: '#ffe0b2' },
          '40': { value: '#ffb74d' },
          '60': { value: '#f97316' },
          '80': { value: '#ea6a0a' },
          '90': { value: '#d45d00' },
          '100': { value: '#bf5000' },
        },
      },
    },
  },
});

const formFields = {
  signIn: {
    username: { label: 'メールアドレス', placeholder: 'メールアドレスを入力' },
    password: { label: 'パスワード', placeholder: 'パスワードを入力' },
  },
  setupTotp: {
    QR: { totpIssuer: 'ツミビット' },
    confirmation_code: { label: '確認コード', placeholder: 'Bitwardenの6桁のコード' },
  },
  confirmSignIn: {
    confirmation_code: { label: '確認コード', placeholder: 'Bitwardenの6桁のコード' },
  },
};

function TopBar({ title, onBack, onMenu, center }) {
  return (
    <header className="top-bar">
      <div className="top-bar__inner">
        {onBack ? (
          <button type="button" className="text-btn" onClick={onBack}>‹ 戻る</button>
        ) : (
          <div className="brand">
            <span className="brand__mark" aria-hidden>₿</span>
            <span className="brand__name">ツミビット</span>
          </div>
        )}
        {center && <div className="brand brand--center"><span className="brand__name">{title}</span></div>}
        {onMenu ? (
          <button type="button" className="icon-btn" aria-label="メニュー" onClick={onMenu}>
            <span className="icon-btn__dot" />
            <span className="icon-btn__dot" />
            <span className="icon-btn__dot" />
          </button>
        ) : (
          <div style={{ width: 48 }} />
        )}
      </div>
    </header>
  );
}

function MenuPage({ onNavigate, onSignOut, headingRef }) {
  const [theme, setThemeState] = useState(() => window.tumibitTheme?.get() || 'system');
  const setTheme = (m) => { window.tumibitTheme?.set(m); setThemeState(m); };
  const themeHint = theme === 'system' ? 'システム設定に従う' : theme === 'light' ? 'ライトモード' : 'ダークモード';

  return (
    <div className="app">
      <TopBar title="アカウント" center onBack={() => onNavigate('home')} />
      <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">アカウント</h1>
      <div className="menu-list">
        <div className="theme-picker">
          <div className="theme-picker__head">
            <span className="theme-picker__label">外観</span>
            <span className="theme-picker__hint">{themeHint}</span>
          </div>
          <div className="theme-picker__row">
            {[
              { k: 'light', label: 'ライト', icon: '☀' },
              { k: 'dark', label: 'ダーク', icon: '☾' },
              { k: 'system', label: 'システム', icon: '◐' },
            ].map((t) => (
              <button
                key={t.k}
                type="button"
                className="theme-opt"
                data-active={theme === t.k}
                onClick={() => setTheme(t.k)}
              >
                <span className="theme-opt__icon" aria-hidden>{t.icon}</span>
                <span className="theme-opt__label">{t.label}</span>
              </button>
            ))}
          </div>
        </div>

        <button className="menu-item" onClick={() => onNavigate('network')}>
          <span className="menu-item__icon" aria-hidden>⇄</span>
          <span className="menu-item__body">
            <span className="menu-item__title">送金手数料</span>
            <span className="menu-item__sub">Bitcoinネットワークの混雑状況</span>
          </span>
          <span className="chev" aria-hidden>›</span>
        </button>
        <button className="menu-item" onClick={() => onNavigate('api')}>
          <span className="menu-item__icon">⚙</span>
          <span className="menu-item__body">
            <span className="menu-item__title">GMOコイン API設定</span>
            <span className="menu-item__sub">取引APIキー / シークレット</span>
          </span>
          <span className="chev" aria-hidden>›</span>
        </button>
        <button className="menu-item" onClick={() => onNavigate('password')}>
          <span className="menu-item__icon">⚿</span>
          <span className="menu-item__body">
            <span className="menu-item__title">パスワードを変更</span>
            <span className="menu-item__sub">ツミビットのログインパスワード</span>
          </span>
          <span className="chev" aria-hidden>›</span>
        </button>
        <button className="menu-item menu-item--danger" onClick={onSignOut}>
          <span className="menu-item__icon">⏻</span>
          <span className="menu-item__body">
            <span className="menu-item__title">サインアウト</span>
          </span>
        </button>
      </div>
    </div>
  );
}

function ApiPage({ savedSettings, onNavigate, onSaved, headingRef }) {
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSave = async () => {
    if (!key || !secret) return;
    if (!savedSettings) { setError('設定の読み込みが完了していません'); return; }
    setBusy(true);
    setError('');
    try {
      const body = { apiKey: key, apiSecret: secret, revision: savedSettings.revision };
      const res = await authFetch(API_URL, { method: 'POST', body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.message || 'API通信エラー');
      setSaved(true);
      onSaved({ ...savedSettings, apiConfigured: true, revision: result.revision,
        paused: result.paused ?? savedSettings.paused });
      setTimeout(() => onNavigate('home'), 800);
    } catch (e) {
      setError(e.message || '保存に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <TopBar title="API設定" center onBack={() => onNavigate('menu')} />
      <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">API設定</h1>
      <main className="form-page">
        <div className="callout">
          <div className="callout__title">GMOコイン 取引API</div>
          <div className="callout__body">
            {savedSettings?.apiConfigured
              ? '認証情報は暗号化して保存されています。変更する場合だけ、新しい値を両方入力してください。'
              : '取引権限を有効にしたAPIキーを発行して入力してください。暗号化して保存されます。'}
          </div>
        </div>

        <label className="input-block">
          <span className="input-block__label">APIキー</span>
          <div className="input-affix">
            <input
              type={showKey ? 'text' : 'password'}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="••••••••••••••••"
              autoComplete="off"
            />
            <button type="button" className="affix-btn" onClick={() => setShowKey(!showKey)}>
              {showKey ? '隠す' : '表示'}
            </button>
          </div>
        </label>

        <label className="input-block">
          <span className="input-block__label">APIシークレット</span>
          <div className="input-affix">
            <input
              type={showSecret ? 'text' : 'password'}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder="••••••••••••••••"
              autoComplete="off"
            />
            <button type="button" className="affix-btn" onClick={() => setShowSecret(!showSecret)}>
              {showSecret ? '隠す' : '表示'}
            </button>
          </div>
        </label>

        <button
          type="button"
          className="btn btn--primary btn--block"
          disabled={!key || !secret || busy}
          onClick={handleSave}
        >
          {busy ? '保存中…' : '保存する'}
        </button>
        {error && <p className="error-message" role="alert">{error}</p>}
        {saved && (
          <div className="toast toast--inline">
            <span className="toast__check">✓</span>API設定を保存しました
          </div>
        )}
      </main>
    </div>
  );
}

function PasswordPage({ onNavigate, headingRef }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [conf, setConf] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const reqs = [
    { k: 'len', ok: next.length >= 8, label: '8文字以上' },
    { k: 'upper', ok: /[A-Z]/.test(next), label: '大文字' },
    { k: 'lower', ok: /[a-z]/.test(next), label: '小文字' },
    { k: 'num', ok: /[0-9]/.test(next), label: '数字' },
    { k: 'sym', ok: /[^A-Za-z0-9]/.test(next), label: '記号' },
  ];
  const allOk = reqs.every((r) => r.ok);
  const match = conf.length > 0 && next === conf;
  const canSave = cur && allOk && match && !busy;
  const strength = reqs.filter((r) => r.ok).length;

  const submit = async () => {
    if (!canSave) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await updatePassword({ oldPassword: cur, newPassword: next });
      setSuccess('パスワードを変更しました。安全のため全デバイスからサインアウトします…');
      setCur(''); setNext(''); setConf('');
      try {
        await new Promise((r) => setTimeout(r, 1500));
        await signOut({ global: true });
      } catch (signOutErr) {
        setSuccess('');
        setError('全デバイスからのサインアウトに失敗しました。お手数ですがメニューから手動でサインアウトしてください。');
      }
    } catch (e) {
      if (e.name === 'NotAuthorizedException') {
        setError('現在のパスワードが正しくありません');
      } else if (e.name === 'InvalidPasswordException') {
        setError('パスワードの形式が正しくありません');
      } else {
        setError('エラーが発生しました: ' + (e.message || ''));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <TopBar title="パスワード変更" center onBack={() => onNavigate('menu')} />
      <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">パスワード変更</h1>
      <main className="form-page">
        <label className="input-block">
          <span className="input-block__label">現在のパスワード</span>
          <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
        </label>

        <label className="input-block">
          <span className="input-block__label">新しいパスワード</span>
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          <div className="strength">
            <div className="strength__bars">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} className="strength__bar" data-on={i < strength} data-level={strength} />
              ))}
            </div>
            <span className="strength__label">{['弱い', '弱い', '普通', '強い', '強い', '最強'][strength]}</span>
          </div>
          <ul className="reqs">
            {reqs.map((r) => (
              <li key={r.k} data-ok={r.ok}>
                <span className="reqs__check">{r.ok ? '✓' : '○'}</span>{r.label}
              </li>
            ))}
          </ul>
        </label>

        <label className="input-block">
          <span className="input-block__label">新しいパスワード（確認）</span>
          <input type="password" value={conf} onChange={(e) => setConf(e.target.value)} autoComplete="new-password" />
          {conf && (
            <span className={`input-block__hint ${match ? 'ok' : 'err'}`}>
              {match ? '✓ 一致' : '一致しません'}
            </span>
          )}
        </label>

        <button type="button" className="btn btn--primary btn--block" disabled={!canSave} onClick={submit}>
          {busy ? '変更中…' : 'パスワードを変更する'}
        </button>
        {error && <p className="error-message" role="alert">{error}</p>}
        {success && <p className="success-message" role="status">{success}</p>}
      </main>
    </div>
  );
}

export function MainApp({ signOut }) {
  const [page, navigate] = useState('home');
  const [savedSettings, setSavedSettings] = useState(null);
  const [loadError, setLoadError] = useState('');
  const headingRef = useRef(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [page]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await authFetch(API_URL, { signal: controller.signal });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || '設定の取得に失敗しました');
        if (controller.signal.aborted) return;
        setSavedSettings({
          revision: data.revision ?? null,
          paused: data.paused === true,
          bonusDays: data.bonusDays ?? [],
          balanceReminderDays: data.balanceReminderDays ?? [3, 1],
          hasSchedule: data.amount != null && data.frequency != null && data.scheduleTime != null
            && (data.frequency === 'daily' || data.scheduleDay != null),
          amount: data.amount ?? 10000,
          frequency: data.frequency || 'monthly',
          scheduleDay: data.scheduleDay ?? 1,
          scheduleTime: data.scheduleTime ?? 0,
          apiConfigured: !!data.apiConfigured,
        });
      } catch (e) {
        if (!controller.signal.aborted) setLoadError(e.message || '設定の取得に失敗しました');
      }
    };
    load();
    return () => controller.abort();
  }, []);

  if (loadError) {
    return (
      <div className="root">
        <main className="hist-main">
          <h1>設定を読み込めません</h1>
          <p className="error-message" role="alert">{loadError}</p>
          <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
            再読み込み
          </button>
        </main>
      </div>
    );
  }

  return (
    <div className="root">
      {savedSettings ? (
        <div hidden={page !== 'home'}>
          <HomePage
            active={page === 'home'}
            savedSettings={savedSettings}
            onNavigate={navigate}
            onSaved={setSavedSettings}
          />
        </div>
      ) : <p className="hist-empty" role="status">設定を読み込み中…</p>}
      {page === 'network' && (
        <div className="app">
          <TopBar title="送金手数料" center onBack={() => navigate('menu')} />
          <NetworkPage headingRef={headingRef} />
        </div>
      )}
      {page === 'menu' && (
        <MenuPage onNavigate={navigate} onSignOut={signOut} headingRef={headingRef} />
      )}
      {page === 'api' && (
        <ApiPage
          savedSettings={savedSettings}
          onNavigate={navigate}
          onSaved={(next) => setSavedSettings(next)}
          headingRef={headingRef}
        />
      )}
      {page === 'password' && (
        <PasswordPage onNavigate={navigate} headingRef={headingRef} />
      )}
    </div>
  );
}

const components = {
  Header() {
    return (
      <div className="auth-header">
        <h1>ツミビット</h1>
        <p>BTC自動積立サービス</p>
      </div>
    );
  },
  SetupTotp: {
    Header() {
      return (
        <div className="auth-header">
          <h2>認証アプリの登録</h2>
          <p>Bitwarden AuthenticatorでQRコードを読み取り、表示された6桁のコードを入力してください。</p>
        </div>
      );
    },
  },
};

function App() {
  return (
    <ThemeProvider theme={theme}>
      <Authenticator hideSignUp formFields={formFields} components={components}>
        {({ signOut }) => <MainApp signOut={signOut} />}
      </Authenticator>
    </ThemeProvider>
  );
}

export default App;
