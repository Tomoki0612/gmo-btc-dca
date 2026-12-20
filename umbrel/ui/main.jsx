import { useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { HomePage } from '../../frontend/src/HomePage';
import { NetworkPage } from '../../frontend/src/NetworkPage';
import '../../frontend/src/index.css';
import '../../frontend/src/App.css';
import './local.css';
import { login, authFetch, API_URL } from './api';

function LocalApp() {
  const [settings, save] = useState(null);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [events, setEvents] = useState([]);
  const [fees, setFees] = useState(false);
  const panel = useRef(null);
  const heading = useRef(null);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    e.currentTarget.reset();
    wait(true);
    fail('');
    try {
      await login(data.get('password'), data.get('code'));
      const res = await authFetch(API_URL);
      if (!res.ok) throw new Error('設定を取得できませんでした');
      save(await res.json());
    } catch (err) {
      fail(err.message);
    } finally {
      wait(false);
    }
  }

  async function open() {
    panel.current.showModal();
    setEvents(null);
    try {
      const res = await authFetch('/api/events');
      if (!res.ok) throw new Error();
      setEvents(await res.json());
    } catch {
      setEvents([{ at: '', message: '記録を取得できませんでした' }]);
    }
  }

  if (!settings) return <main className="entry">
    <form onSubmit={submit}>
      <div className="brand"><span className="brand__mark">₿</span>ツミビット</div>
      <h1>積立管理にログイン</h1>
      <label>アプリのパスワード<input name="password" type="password" required autoComplete="current-password" /></label>
      <label>認証アプリの確認コード<input name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" placeholder="6桁" /></label>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button className="btn btn--primary" disabled={busy}>{busy ? '確認中…' : 'ログイン'}</button>
      <p>初回登録はサーバーの管理端末で行います。</p>
    </form>
  </main>;

  return <div className="root">
    <HomePage active savedSettings={settings} onSaved={save} onNavigate={open} />
    <dialog className="local-panel" ref={panel} onClose={() => setFees(false)}>
      <button className="text-btn" onClick={() => panel.current.close()}>閉じる</button>
      <h2>運用状況</h2>
      <p>{settings.live ? '本番モード · 再起動後は一時停止' : '試算モード · 実際の発注と通知は行いません'}</p>
      <p>GMO API鍵　{settings.apiConfigured ? '設定あり' : '未設定'}<br />
        Discord　{settings.discord ? '設定あり' : '未設定'}</p>
      <p>鍵と通知先は管理端末から設定します。変更後は再起動してください。</p>
      <h3>試算・通知記録</h3>
      {!events ? '読み込み中…' : !events.length ? '記録はまだありません。' :
        events.map((e, i) => <p key={i}>{e.at.slice(0,16).replace('T',' ')}　{e.message}</p>)}
      <button className="text-btn" onClick={() => setFees(!fees)}>送金手数料（mempool.space）</button>
      {fees && <NetworkPage headingRef={heading} />}
      <hr />
      <button className="btn" onClick={async () => {
        try { await authFetch('/api/logout', {method: 'POST'}); } finally { location.reload(); }
      }}>ログアウト</button>
    </dialog>
  </div>;
}
createRoot(document.getElementById('root')).render(<LocalApp />);
