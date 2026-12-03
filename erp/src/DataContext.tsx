import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  where,
  type FirestoreError,
  type Query,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { categoriesCol, movementsCol, productsCol, salesCol } from './data';
import type { Category, Movement, Product, Sale } from './types';

interface DataState {
  categories: Category[];
  products: Product[];
  loading: boolean;
  categoryById: Map<string, Category>;
  /** Preenchido quando a sincronização em tempo real caiu (e está tentando voltar). */
  syncError: string | null;
}

const DataContext = createContext<DataState | null>(null);

const RETRY_MS = 5000;

// Quando um listener do Firestore dá erro ele é encerrado de vez, e a tela
// congelava sem aviso até recarregar a página. Aqui ele é reaberto sozinho.
function liveQuery(
  q: Query,
  onData: (snap: QuerySnapshot) => void,
  onError: (error: FirestoreError | null) => void = () => {},
): Unsubscribe {
  let unsubscribe: Unsubscribe | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const start = () => {
    unsubscribe = onSnapshot(
      q,
      (snap) => {
        onError(null);
        onData(snap);
      },
      (error) => {
        console.error('Sincronização em tempo real caiu:', error);
        onError(error);
        unsubscribe = null;
        if (!stopped) timer = setTimeout(start, RETRY_MS);
      },
    );
  };

  start();
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe?.();
  };
}

function describeSyncError(error: FirestoreError) {
  if (error.code === 'permission-denied' || error.code === 'unauthenticated') {
    return 'Sem permissão para ler os dados. Saia e entre de novo.';
  }
  return `A atualização em tempo real caiu (${error.code}). Tentando reconectar…`;
}

// Categorias e produtos ficam sincronizados em tempo real com o app.
export function DataProvider({ children }: { children: ReactNode }) {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [categoriesError, setCategoriesError] = useState<FirestoreError | null>(null);
  const [productsError, setProductsError] = useState<FirestoreError | null>(null);

  useEffect(() => {
    const unsubCategories = liveQuery(
      query(categoriesCol, orderBy('name')),
      (snap) =>
        setCategories(
          snap.docs.map((d) => ({
            id: d.id,
            name: d.get('name') ?? '',
            color: d.get('color') ?? '#2B4479',
          })),
        ),
      setCategoriesError,
    );
    const unsubProducts = liveQuery(
      query(productsCol, orderBy('name')),
      (snap) =>
        setProducts(
        snap.docs.map((d) => ({
          id: d.id,
          code: d.get('code') ?? '',
          name: d.get('name') ?? '',
          categoryId: d.get('categoryId') ?? '',
          quantity: d.get('quantity') ?? 0,
          minStock: d.get('minStock') ?? 0,
          price: d.get('price') ?? 0,
          photo: d.get('photo') ?? null,
        })),
      ),
      setProductsError,
    );
    return () => {
      unsubCategories();
      unsubProducts();
    };
  }, []);

  const syncFailure = categoriesError ?? productsError;
  const value = useMemo<DataState>(
    () => ({
      categories: categories ?? [],
      products: products ?? [],
      loading: categories === null || products === null,
      categoryById: new Map((categories ?? []).map((c) => [c.id, c])),
      syncError: syncFailure ? describeSyncError(syncFailure) : null,
    }),
    [categories, products, syncFailure],
  );

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData precisa estar dentro de DataProvider');
  return ctx;
}

export function useMovements(max: number) {
  const [movements, setMovements] = useState<Movement[] | null>(null);

  useEffect(
    () =>
      liveQuery(query(movementsCol, orderBy('createdAt', 'desc'), limit(max)), (snap) =>
        setMovements(
          snap.docs.map(
            (d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }) as Movement,
          ),
        ),
      ),
    [max],
  );

  return movements;
}

// Movimentações dos últimos `days` dias (1 = só hoje), da mais recente para a mais antiga.
export function useMovementsSince(days: number) {
  const [movements, setMovements] = useState<Movement[] | null>(null);

  useEffect(() => {
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - (days - 1));
    setMovements(null);
    return liveQuery(
      query(movementsCol, where('createdAt', '>=', Timestamp.fromDate(since)), orderBy('createdAt', 'desc')),
      (snap) =>
        setMovements(
          snap.docs.map(
            (d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }) as Movement,
          ),
        ),
    );
  }, [days]);

  return movements;
}

// Vendas dos últimos `days` dias (1 = só hoje), da mais recente para a mais antiga.
export function useSales(days: number) {
  const [sales, setSales] = useState<Sale[] | null>(null);

  useEffect(() => {
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - (days - 1));
    setSales(null);
    return liveQuery(
      query(salesCol, where('createdAt', '>=', Timestamp.fromDate(since)), orderBy('createdAt', 'desc')),
      (snap) =>
        setSales(
          snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }) as Sale),
        ),
    );
  }, [days]);

  return sales;
}
