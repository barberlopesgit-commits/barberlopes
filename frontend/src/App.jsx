import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import WhatsAppButton from "./components/WhatsAppButton";
import PrivateRoute, { RoleRoute } from "./routes/PrivateRoute";
// Painéis do barbeiro e do admin só são baixados por quem entra neles (o site público fica mais leve).
const BarberPanel = lazy(() => import("./pages/BarberPanel"));
const AdminPanel = lazy(() => import("./pages/AdminPanel"));
import AuthCallback from "./pages/AuthCallback";
import Home from "./pages/Home";
import Login from "./pages/Login";
import ForgotPassword from "./pages/ForgotPassword";
import Dashboard from "./pages/Dashboard";
import Booking from "./pages/Booking";
import Store from "./pages/Store";
import Cardapio from "./pages/Cardapio";
import Eventos from "./pages/Eventos";
import Product from "./pages/Product";
import Cart from "./pages/Cart";
import Checkout from "./pages/Checkout";
import Order from "./pages/Order";
import MyOrders from "./pages/MyOrders";
import Vip from "./pages/Vip";
import MySubscription from "./pages/MySubscription";
import Registration from "./pages/Registration";
import Privacidade from "./pages/Privacidade";
import { LoadingBlock } from "./components/ui/Spinner";

const panel = (el) => <Suspense fallback={<div className="mx-auto max-w-5xl px-4 py-10"><LoadingBlock label="Carregando painel..." lines={3} /></div>}>{el}</Suspense>;

export default function App() {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/recuperar-senha" element={<ForgotPassword />} />
          <Route path="/cardapio" element={<Cardapio />} />
          <Route path="/eventos" element={<Eventos />} />
          <Route path="/loja" element={<Store />} />
          <Route path="/loja/:id" element={<Product />} />
          <Route path="/carrinho" element={<Cart />} />
          <Route path="/vip" element={<Vip />} />
          <Route path="/privacidade" element={<Privacidade />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route element={<PrivateRoute />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/agendar" element={<Booking />} />
            <Route path="/checkout" element={<Checkout />} />
            <Route path="/pedidos" element={<MyOrders />} />
            <Route path="/pedidos/:id" element={<Order />} />
            <Route path="/minha-assinatura" element={<MySubscription />} />
            <Route path="/inscricoes/:id" element={<Registration />} />
            <Route element={<RoleRoute role="barber" />}>
              <Route path="/painel" element={panel(<BarberPanel />)} />
            </Route>
            <Route element={<RoleRoute role="admin" />}>
              <Route path="/admin" element={panel(<AdminPanel />)} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />
      <WhatsAppButton />
    </div>
  );
}
