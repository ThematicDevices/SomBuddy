import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import { WineProvider, AuthProvider, ToastProvider, ChatProvider, ApiKeyProvider } from './contexts';
import { Layout, ProtectedRoute, ErrorBoundary } from './components';
import {
  Tonight,
  Dashboard,
  Collection,
  AddWine,
  BatchAddWines,
  WineDetail,
  Sommelier,
  Settings,
  Search,
  Notes,
  Login,
  Signup,
  ForgotPassword,
  ResetPassword,
  RestaurantAdvisor
} from './pages';

/**
 * Routing for the revitalization slice.
 *
 * Tonight takes `/`, because the home screen should answer what to open.
 * The old Dashboard did not go anywhere: it moved to `/dashboard`, shows up
 * as the "Overview" tab beside Tonight, and sits in the desktop rail. Every
 * other existing path keeps its exact URL, so bookmarks, wine deep links,
 * and the links inside pages all still work.
 *
 * `/cellar`, `/scan`, `/ask`, and `/tonight` are redirects, not second copies
 * of a page. They let the new names be typeable and shareable now, and they
 * give a later slice a clean place to promote the real routes if Richard
 * wants the URLs to match the labels.
 */
function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <ApiKeyProvider>
              <WineProvider>
                <ChatProvider>
                  <BrowserRouter>
                <Routes>
                  {/* Public routes */}
                  <Route path="/login" element={<Login />} />
                  <Route path="/signup" element={<Signup />} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                  <Route path="/reset-password" element={<ResetPassword />} />

                  {/* Protected routes */}
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute>
                        <Layout />
                      </ProtectedRoute>
                    }
                  >
                    <Route index element={<Tonight />} />
                    <Route path="dashboard" element={<Dashboard />} />
                    <Route path="collection" element={<Collection />} />
                    <Route path="add" element={<AddWine />} />
                    <Route path="add/batch" element={<BatchAddWines />} />
                    <Route path="wine/:id" element={<WineDetail />} />
                    <Route path="sommelier" element={<Sommelier />} />
                    <Route path="restaurant" element={<RestaurantAdvisor />} />
                    <Route path="notes" element={<Notes />} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="search" element={<Search />} />

                    {/* New names, old pages. Redirects only. */}
                    <Route path="tonight" element={<Navigate to="/" replace />} />
                    <Route path="cellar" element={<Navigate to="/collection" replace />} />
                    <Route path="scan" element={<Navigate to="/add" replace />} />
                    <Route path="ask" element={<Navigate to="/sommelier" replace />} />

                    {/* Unknown protected paths used to render a blank shell. */}
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Route>
                </Routes>
                </BrowserRouter>
              </ChatProvider>
            </WineProvider>
          </ApiKeyProvider>
        </AuthProvider>
      </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
