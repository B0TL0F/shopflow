import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { cartItems, cartTotal, changeQuantity, formatPrice } from './cart.js';
import './style.css';

const VERSION = import.meta.env.VITE_APP_VERSION ?? 'local';

async function api(path, { token, body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not reach the shop. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'The shop is not responding. Try again.'), { status: res.status });
  return data;
}

function Account({ onSession }) {
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = mode === 'register';

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      onSession(await api(`/users/${mode}`, { body: Object.fromEntries(new FormData(event.target)) }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2>{isNew ? 'Create account' : 'Sign in'}</h2>
      {isNew && <label>Name<input name="name" autoComplete="name" required maxLength="100" /></label>}
      <label>Email<input name="email" type="email" autoComplete="email" required /></label>
      <label>
        Password
        <input name="password" type="password" required minLength={isNew ? 10 : 1} autoComplete={isNew ? 'new-password' : 'current-password'} />
        {isNew && <small>At least 10 characters</small>}
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{isNew ? 'Create account' : 'Sign in'}</button>
      <button type="button" className="link" onClick={() => { setMode(isNew ? 'login' : 'register'); setError(''); }}>
        {isNew ? 'I already have an account' : 'Create an account'}
      </button>
    </form>
  );
}

function App() {
  const [products, setProducts] = useState(null);
  const [cart, setCart] = useState({});
  const [orders, setOrders] = useState([]);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  // Kept in memory only: a page refresh signs you out, but scripts cannot steal it from storage.
  const [session, setSession] = useState(null);

  const loadProducts = useCallback(
    () => api('/products').then(setProducts).catch((err) => { setProducts([]); setMessage({ error: true, text: err.message }); }),
    [],
  );
  useEffect(() => { loadProducts(); }, [loadProducts]);
  useEffect(() => {
    if (session) api('/orders', { token: session.token }).then(setOrders).catch((err) => setMessage({ error: true, text: err.message }));
    else setOrders([]);
  }, [session]);

  async function placeOrder() {
    setBusy(true);
    try {
      const order = await api('/orders', { token: session.token, body: { items: cartItems(cart) } });
      setOrders((all) => [order, ...all]);
      setCart({});
      setMessage({ text: `Order ${order.id} placed.` });
    } catch (err) {
      if (err.status === 401) setSession(null);
      setMessage({ error: true, text: err.message });
    }
    await loadProducts();
    setBusy(false);
  }

  const items = cartItems(cart);
  return (
    <>
      <header>
        <h1>ShopFlow: desk goods</h1>
        {session && <div>{session.user.name} <button className="link" onClick={() => setSession(null)}>Sign out</button></div>}
      </header>
      <main>
        <section aria-label="Products">
          {message && <p className={message.error ? 'notice error' : 'notice'} role="status">{message.text}</p>}
          {products === null && <p>Loading products…</p>}
          {products?.length === 0 && <button onClick={loadProducts}>Reload products</button>}
          <ul className="products">
            {products?.map((p) => (
              <li key={p.id}>
                <h2>{p.name}</h2>
                <p>{p.description}</p>
                <div className="row">
                  <strong>{formatPrice(p.pricePaise)}</strong>
                  <small>{p.stock ? `${p.stock} in stock` : 'Out of stock'}</small>
                </div>
                <button disabled={(cart[p.id] ?? 0) >= p.stock} onClick={() => setCart((c) => changeQuantity(c, p.id, 1, p.stock))}>
                  Add to cart
                </button>
              </li>
            ))}
          </ul>
        </section>
        <aside>
          <div className="panel">
            <h2>Cart</h2>
            {items.length === 0 && <p>Your cart is empty.</p>}
            {items.map(({ productId, quantity }) => {
              const p = products.find((x) => x.id === productId);
              return p && (
                <div className="row" key={productId}>
                  <span>{p.name}</span>
                  <span className="qty">
                    <button aria-label={`Remove one ${p.name}`} onClick={() => setCart((c) => changeQuantity(c, productId, -1, p.stock))}>−</button>
                    {quantity}
                    <button aria-label={`Add one ${p.name}`} onClick={() => setCart((c) => changeQuantity(c, productId, 1, p.stock))}>+</button>
                  </span>
                </div>
              );
            })}
            {items.length > 0 && (
              <>
                <div className="row total"><span>Total</span><strong>{formatPrice(cartTotal(cart, products))}</strong></div>
                {session
                  ? <button className="primary" disabled={busy} onClick={placeOrder}>Place order</button>
                  : <p>Sign in below to place your order.</p>}
              </>
            )}
          </div>
          {!session && <Account onSession={setSession} />}
          {session && (
            <div className="panel">
              <h2>Your orders</h2>
              {orders.length === 0 && <p>No orders yet.</p>}
              {orders.map((o) => (
                <div className="row" key={o.id}>
                  <span>Order {o.id}<br /><small>{o.lines.map((l) => `${l.quantity} × ${l.name}`).join(', ')}</small></span>
                  <strong>{formatPrice(o.totalPaise)}</strong>
                </div>
              ))}
            </div>
          )}
        </aside>
      </main>
      <footer>Version {VERSION}</footer>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
