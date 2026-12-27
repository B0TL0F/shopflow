export const formatPrice = (paise) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(paise / 100);

// A cart is a plain object: { [productId]: quantity }
export function changeQuantity(cart, productId, delta, stock) {
  const quantity = Math.min(Math.max((cart[productId] ?? 0) + delta, 0), stock);
  const next = { ...cart, [productId]: quantity };
  if (!quantity) delete next[productId];
  return next;
}

export const cartItems = (cart) =>
  Object.entries(cart).map(([productId, quantity]) => ({ productId: Number(productId), quantity }));

export const cartTotal = (cart, products) =>
  products.reduce((sum, p) => sum + p.pricePaise * (cart[p.id] ?? 0), 0);
