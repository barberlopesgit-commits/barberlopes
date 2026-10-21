import { Routes, Route, Navigate } from "react-router-dom";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import WhatsAppButton from "./components/WhatsAppButton";
import PrivateRoute, { RoleRoute } from "./routes/PrivateRoute";
import BarberPanel from "./pages/BarberPanel";
import AdminPanel from "./pages/AdminPanel";
import AuthCallback from "./pages/AuthCallback";
import Home from "./pages/Home";
import Login from "./pages/Login";
import ForgotPassword from "./pages/ForgotPassword";
import Dashboard from "./pages/Dashboard";
import Booking from "./pages/Booking";
import Store from "./pages/Store";
import Product from "./pages/Product";
import Cart from "./pages/Cart";
import Checkout from "./pages/Checkout";
import Order from "./pages/Order";
import MyOrders from "./pages/MyOrders";
import Vip from "./pages/Vip";
import MySubscription from "./pages/MySubscription";

export default function App() {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/recuperar-senha" element={<ForgotPassword />} />
          <Route path="/loja" element={<Store />} />
          <Route path="/loja/:id" element={<Product />} />
          <Route path="/carrinho" element={<Cart />} />
          <Route path="/vip" element={<Vip />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route element={<PrivateRoute />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/agendar" element={<Booking />} />
            <Route path="/checkout" element={<Checkout />} />
            <Route path="/pedidos" element={<MyOrders />} />
            <Route path="/pedidos/:id" element={<Order />} />
            <Route path="/minha-assinatura" element={<MySubscription />} />
            <Route element={<RoleRoute role="barber" />}>
              <Route path="/painel" element={<BarberPanel />} />
            </Route>
            <Route element={<RoleRoute role="admin" />}>
              <Route path="/admin" element={<AdminPanel />} />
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
