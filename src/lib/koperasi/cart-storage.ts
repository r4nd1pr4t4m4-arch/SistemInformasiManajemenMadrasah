export interface KoperasiCartItem {
  productId: string;
  name: string;
  price: number;
  stock: number;
  imageUrl: string;
  imageUrls?: string[];
  qty: number;
  selected: boolean;
}

export const MAX_KERANJANG_ITEMS = 20;

function keyFor(userId: string): string {
  return `kop_keranjang_${userId || 'guest'}`;
}

export function loadKoperasiCart(userId: string): KoperasiCartItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(keyFor(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_KERANJANG_ITEMS);
  } catch {
    return [];
  }
}

export function saveKoperasiCart(userId: string, items: KoperasiCartItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(keyFor(userId), JSON.stringify(items.slice(0, MAX_KERANJANG_ITEMS)));
  } catch {
    // ignore storage quota errors
  }
}

export function addItemToKoperasiCart(
  userId: string,
  product: {
    id: string;
    name: string;
    price: number;
    stock: number;
    image_url?: string;
    image_urls?: string[];
  }
): { ok: boolean; items: KoperasiCartItem[]; message: string } {
  const current = loadKoperasiCart(userId);
  if (!Number.isFinite(product.stock) || product.stock <= 0) {
    return { ok: false, items: current, message: 'Stok produk sedang habis.' };
  }
  const normalizedUrls =
    Array.isArray(product.image_urls) && product.image_urls.length > 0
      ? product.image_urls.filter(Boolean)
      : product.image_url
        ? [product.image_url]
        : [];
  const primaryUrl = normalizedUrls[0] || product.image_url || '';

  const existingIdx = current.findIndex((i) => i.productId === product.id);
  if (existingIdx >= 0) {
    const item = current[existingIdx];
    if (item.qty >= product.stock) {
      return { ok: false, items: current, message: 'Jumlah di keranjang sudah mencapai batas stok.' };
    }
    const next = [...current];
    next[existingIdx] = {
      ...item,
      qty: item.qty + 1,
      price: product.price,
      stock: product.stock,
      imageUrl: primaryUrl || item.imageUrl,
      imageUrls: normalizedUrls.length > 0 ? normalizedUrls : item.imageUrls,
    };
    saveKoperasiCart(userId, next);
    return { ok: true, items: next, message: `${product.name} (+1) ditambahkan ke keranjang.` };
  }
  if (current.length >= MAX_KERANJANG_ITEMS) {
    return { ok: false, items: current, message: `Maksimal ${MAX_KERANJANG_ITEMS} jenis produk di keranjang.` };
  }
  const next: KoperasiCartItem[] = [
    ...current,
    {
      productId: product.id,
      name: product.name,
      price: product.price,
      stock: product.stock,
      imageUrl: primaryUrl,
      imageUrls: normalizedUrls,
      qty: 1,
      selected: true,
    },
  ];
  saveKoperasiCart(userId, next);
  return { ok: true, items: next, message: `${product.name} ditambahkan ke keranjang.` };
}
