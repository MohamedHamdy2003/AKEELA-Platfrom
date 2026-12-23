import { navigation } from './lib/navigation';
import { Suspense, useEffect, useState } from 'react';
import { lazyWithRetry, prefetchModule } from '@akeela/portal/chunk-recovery';
import type { User } from '@akeela/portal/models';
import type { RealtimeStatus } from '@akeela/portal/realtime';
import { ArabicDateFields } from '@akeela/portal/arabic-date-fields';
import {
  AuthPage,
  ErrorBoundary,
  Failure,
  Loading,
  PageTitle,
  Shell,
} from '@akeela/portal/ui';
import { useSessionRestore } from '@akeela/portal/use-session-restore';
import { api, base } from './lib/api';
import { ArabicFields } from './components/arabic-fields';
import { AdminActions } from './features/orders';
import { Home } from './features/home';
import { SupportPhones } from './features/support-phones';
import { AccountScreen, OrdersBoard } from '@akeela/portal/screens';

const loadRestaurants = () =>
  import('./features/restaurants').then((m) => ({ default: m.Restaurants }));
const loadUsersModule = () => import('./features/users');
const loadPolicies = () =>
  import('./features/policies').then((m) => ({ default: m.Policies }));

const Restaurants = lazyWithRetry(loadRestaurants);
const Users = lazyWithRetry(() =>
  loadUsersModule().then((m) => ({ default: m.Users })),
);
const Companies = lazyWithRetry(() =>
  loadUsersModule().then((m) => ({ default: m.Companies })),
);
const Policies = lazyWithRetry(loadPolicies);

function prefetchAdminRoute(key: string) {
  if (key === 'restaurants') prefetchModule(loadRestaurants);
  else if (key === 'users' || key === 'companies')
    prefetchModule(loadUsersModule);
  else if (key === 'policies') prefetchModule(loadPolicies);
}
const currentRoute = () => {
  if (typeof window === 'undefined') return 'home';
  if (window.location.hash.startsWith('#/')) {
    const hashKey = window.location.hash.slice(2);
    if (hashKey) {
      window.history.replaceState(null, '', '/' + hashKey);
      return navigation.some(([key]) => key === hashKey) ? hashKey : 'home';
    }
  }
  const segment = window.location.pathname
    .replace(/^\/+|\/+$/g, '')
    .split('/')[0];
  return navigation.some(([key]) => key === segment) ? segment : 'home';
};
export function App() {
  return (
    <ErrorBoundary theme="admin">
      <AdminWorkspace />
    </ErrorBoundary>
  );
}
function AdminWorkspace() {
  const [user, setUser] = useState<User | null>(null),
    [route, setRoute] = useState(currentRoute),
    [revision, setRevision] = useState(0),
    [analyticsRevision, setAnalyticsRevision] = useState(0),
    [ordersStatus, setOrdersStatus] = useState(''),
    [restaurantsStatus, setRestaurantsStatus] = useState(''),
    [authNotice, setAuthNotice] = useState(''),
    [status, setStatus] = useState<RealtimeStatus>('connecting');
  const { restoring, restoreError, retryRestore } = useSessionRestore(
    api,
    setUser,
  );
  useEffect(() => {
    const label = navigation.find(([key]) => key === route)?.[1];
    document.title = user
      ? `AKEELA - إدارة المنصة${label ? ` - ${label}` : ''}`
      : 'AKEELA - إدارة المنصة';
  }, [user, route]);
  useEffect(() => {
    const change = () => setRoute(currentRoute());
    window.addEventListener('popstate', change);
    window.addEventListener('hashchange', change);
    api.onSessionEnd = () => {
      setUser(null);
      setOrdersStatus('');
      setRestaurantsStatus('');
      setStatus('connecting');
    };
    return () => {
      window.removeEventListener('popstate', change);
      window.removeEventListener('hashchange', change);
      api.onSessionEnd = undefined;
    };
  }, []);
  useEffect(() => {
    if (revision === 0) return;
    const timer = setTimeout(() => setAnalyticsRevision(revision), 2000);
    return () => clearTimeout(timer);
  }, [revision]);
  useEffect(() => {
    if (!user) return;
    let active = true;
    let stop: (() => void) | undefined;
    void import('@akeela/portal/realtime')
      .then(({ watchOrders }) => {
        if (!active) return;
        stop = watchOrders({
          baseUrl: base,
          getToken: (forceRefresh) => api.tokenForRealtime(forceRefresh),
          changed: () => setRevision((n) => n + 1),
          status: setStatus,
        });
      })
      .catch(() => {
        if (active) setStatus('offline');
      });
    return () => {
      active = false;
      stop?.();
    };
  }, [user?.user_id]);
  useEffect(() => {
    if (!user) return;
    const win = window as Window & {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number },
      ) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetch = () => {
      prefetchModule(loadRestaurants);
      prefetchModule(loadUsersModule);
      prefetchModule(loadPolicies);
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prefetch, { timeout: 2500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(prefetch, 1200);
    return () => window.clearTimeout(timer);
  }, [user?.user_id]);
  const navigate = (key: string, filter?: string) => {
    if (key === 'orders') setOrdersStatus(filter ?? '');
    if (key === 'restaurants') setRestaurantsStatus(filter ?? '');
    const target = '/' + key;
    if (window.location.pathname !== target) {
      window.history.pushState(null, '', target);
    }
    setRoute(key);
  };
  const forceLocalLogout = () => {
    api.clearSession();
    window.history.replaceState(null, '', '/');
    setRoute('home');
  };
  if (restoring || restoreError)
    return (
      <main
        className="portal session-recovery"
        data-portal="admin"
        aria-label="استعادة الجلسة"
      >
        <section className="session-recovery-panel">
          <h1>{restoring ? 'جارٍ استعادة الجلسة' : 'تعذّر استعادة الجلسة'}</h1>
          {restoring ? (
            <Loading />
          ) : (
            <>
              <Failure error={restoreError} retry={retryRestore} />
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  onClick={forceLocalLogout}
                >
                  تسجيل الخروج والعودة لتسجيل الدخول
                </button>
              </div>
            </>
          )}
        </section>
      </main>
    );
  if (!user)
    return (
      <ArabicFields>
        <AuthPage
          api={api}
          title="إدارة المنصة"
          theme="admin"
          initialNotice={authNotice}
          login={(account) => {
            setAuthNotice('');
            setUser(account);
          }}
        />
      </ArabicFields>
    );
  return (
    <ArabicFields>
      <Shell
        user={user}
        appName="إدارة المنصة"
        theme="admin"
        navigation={navigation}
        route={route}
        navigate={navigate}
        onPrefetch={prefetchAdminRoute}
        status={status}
        forceLocalLogout={forceLocalLogout}
        logout={async () => {
          await api.request('/auth/logout', { method: 'POST' });
          forceLocalLogout();
        }}
      >
        <ErrorBoundary theme="admin" resetKey={route}>
          <Suspense fallback={<Loading />}>
            {route === 'home' && (
              <Home revision={analyticsRevision} navigate={navigate} />
            )}
            {route === 'restaurants' && (
              <Restaurants
                revision={revision}
                analyticsRevision={analyticsRevision}
                initialStatus={restaurantsStatus}
                onInitialStatusConsumed={() => setRestaurantsStatus('')}
              />
            )}
            {route === 'users' && (
              <>
                <PageTitle
                  title="المستخدمون"
                  description="حسابات العملاء وحالة النشاط."
                />
                <Users />
              </>
            )}
            {route === 'companies' && <Companies />}
            {route === 'orders' && (
              <OrdersBoard
                api={api}
                prefix="/admin"
                revision={revision}
                initialStatus={ordersStatus}
                onInitialStatusConsumed={() => setOrdersStatus('')}
                dateFields={(value, change) => (
                  <ArabicDateFields value={value} change={change} />
                )}
                actions={(order, refresh) => (
                  <AdminActions order={order} refresh={refresh} />
                )}
              />
            )}
            {route === 'policies' && <Policies />}
            {route === 'support' && <SupportPhones />}
            {route === 'account' && (
              <AccountScreen
                api={api}
                user={user}
                updated={setUser}
                onPasswordChanged={() =>
                  setAuthNotice(
                    'تم تغيير كلمة المرور بنجاح. سجّل الدخول بكلمة المرور الجديدة.',
                  )
                }
              />
            )}
          </Suspense>
        </ErrorBoundary>
      </Shell>
    </ArabicFields>
  );
}
