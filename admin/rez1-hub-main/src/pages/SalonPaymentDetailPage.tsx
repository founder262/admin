import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi } from "@/utils/adminApi";
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  Copy,
  IndianRupee,
  QrCode,
  Smartphone,
  User,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

const SalonPaymentDetailPage = () => {
  const { salonId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [fromDate, setFromDate] = useState(searchParams.get("from") || "");
  const [toDate, setToDate] = useState(searchParams.get("to") || "");
  const [loading, setLoading] = useState(true);
  const [salon, setSalon] = useState<any>(null);
  const [ownerRequestName, setOwnerRequestName] = useState<string>("");
  const [bookings, setBookings] = useState<any[]>([]);
  const [showQrModal, setShowQrModal] = useState(false);

  useEffect(() => {
    const load = async () => {
      if (!salonId) return;
      setLoading(true);
      try {
        const [salonsRes, bookingsRes] = await Promise.all([
          adminApi.fetch("salons", "*", salonId),
          adminApi.fetch("bookings", "*, customers(full_name, phone, email)", undefined, [
            { column: "salon_id", value: salonId },
          ]),
        ]);
        if (salonsRes && salonsRes.length > 0) {
          const s = salonsRes[0];
          setSalon(s);
          if (s.request_id) {
            try {
              const reqRes = await adminApi.fetch("salon_requests", "owner_name", s.request_id);
              if (reqRes && reqRes[0]?.owner_name) {
                setOwnerRequestName(reqRes[0].owner_name);
              }
            } catch (_) {}
          }
        }
        setBookings(bookingsRes || []);
      } catch (err) {
        console.error("Failed to load salon payment details:", err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [salonId]);

  const handleDateChange = (nextFrom: string, nextTo: string) => {
    setFromDate(nextFrom);
    setToDate(nextTo);
    const params = new URLSearchParams();
    if (nextFrom) params.set("from", nextFrom);
    if (nextTo) params.set("to", nextTo);
    setSearchParams(params);
  };

  const filteredBookings = useMemo(() => {
    return bookings
      .filter((b) => {
        if (b.status === "cancelled" || b.status === "rejected" || b.status === "pending_payment") return false;
        if (b.payment_method === "razorpay" && b.payment_status === "pending") return false;
        const bDate = b.booking_date || "";
        if (fromDate && bDate < fromDate) return false;
        if (toDate && bDate > toDate) return false;
        return true;
      })
      .sort((a, b) => (a.booking_date < b.booking_date ? 1 : -1));
  }, [bookings, fromDate, toDate]);

  const totals = useMemo(() => {
    return filteredBookings.reduce(
      (acc, b) => {
        const totalAmt = Number(b.total_amount ?? 0);
        const salonFee = Math.max(0, Number(b.subtotal ?? totalAmt) - Number(b.offer_discount ?? 0));
        acc.totalPaid += totalAmt;
        acc.salonAmount += salonFee;
        return acc;
      },
      { totalPaid: 0, salonAmount: 0 }
    );
  }, [filteredBookings]);

  const copyText = (text: string, label: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Button variant="outline" size="icon" onClick={() => navigate("/salon-payments")}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <h1 className="text-2xl font-bold text-foreground">
                {salon?.name || "Salon Payment Details"}
              </h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                {(salon?.address || "").split("|||")[0]}
              </p>
            </div>
          </div>

          <div className="flex items-end gap-3">
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold flex items-center gap-1">
                <CalendarDays className="h-3 w-3 text-primary" /> From
              </Label>
              <Input
                type="date"
                value={fromDate}
                onChange={(e) => handleDateChange(e.target.value, toDate)}
                className="h-9"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold flex items-center gap-1">
                <CalendarDays className="h-3 w-3 text-primary" /> To
              </Label>
              <Input
                type="date"
                value={toDate}
                onChange={(e) => handleDateChange(fromDate, e.target.value)}
                className="h-9"
              />
            </div>
          </div>
        </div>

        {/* Owner Payout, Bank Details & QR Code */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="text-sm font-bold uppercase tracking-wider text-primary flex items-center gap-2">
              <Building2 className="h-4 w-4" />
              Owner Payout &amp; Bank Details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-[11px] text-muted-foreground uppercase font-semibold flex items-center gap-1">
                  <User className="h-3 w-3" /> Owner / Account Holder Name
                </p>
                <p className="font-semibold text-foreground mt-1">
                  {salon?.account_holder_name || ownerRequestName || "Not provided"}
                </p>
              </div>
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] text-primary uppercase font-semibold flex items-center gap-1">
                    <Smartphone className="h-3 w-3" /> UPI ID / Phone Number
                  </p>
                  <p className="font-bold text-foreground mt-1">
                    {salon?.upi_number || "Not provided"}
                  </p>
                </div>
                {salon?.upi_number && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 shrink-0"
                    onClick={() => copyText(salon.upi_number, "UPI ID / Phone")}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-[11px] text-muted-foreground uppercase font-semibold">Bank Name</p>
                <p className="font-medium text-foreground mt-1">
                  {salon?.bank_name || "Optional / Not provided"}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] text-muted-foreground uppercase font-semibold">
                    Account Number &amp; IFSC
                  </p>
                  <p className="font-medium text-foreground mt-1">
                    {salon?.account_number
                      ? `${salon.account_number}${salon?.ifsc_code ? ` · ${salon.ifsc_code}` : ""}`
                      : "Optional / Not provided"}
                  </p>
                </div>
                {salon?.account_number && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 shrink-0"
                    onClick={() => copyText(salon.account_number, "Account Number")}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* QR Code Card */}
          <div className="rounded-xl border border-border bg-card p-5 flex flex-col items-center justify-center text-center">
            <p className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-1.5 mb-3">
              <QrCode className="h-4 w-4" />
              UPI Scanner QR Code
            </p>
            {salon?.upi_scanner_url ? (
              <div
                onClick={() => setShowQrModal(true)}
                className="h-40 w-40 rounded-xl border border-border bg-white p-2 cursor-pointer hover:opacity-90 transition-opacity"
                title="Click to enlarge QR code"
              >
                <img
                  src={salon.upi_scanner_url}
                  alt="Salon UPI QR"
                  className="h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="h-40 w-40 rounded-xl border border-dashed border-border flex items-center justify-center text-xs text-muted-foreground px-4">
                No QR code uploaded
              </div>
            )}
          </div>
        </div>

        {/* User Payments Table */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-6 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-foreground">
              User Payments ({filteredBookings.length})
            </h2>
            <div className="text-sm font-bold text-primary flex items-center gap-1">
              <IndianRupee className="h-4 w-4" />
              Total Salon Payout: ₹{totals.salonAmount.toLocaleString("en-IN")} · Total Paid: ₹
              {totals.totalPaid.toLocaleString("en-IN")}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Booking ID
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Customer
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Date &amp; Slot
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Services
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Payment
                  </th>
                  <th className="text-right text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Salon Amount
                  </th>
                  <th className="text-right text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Total Paid
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-muted-foreground">
                      Loading payments...
                    </td>
                  </tr>
                ) : filteredBookings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-10 text-center text-muted-foreground">
                      No user payments found for this salon in the selected date range.
                    </td>
                  </tr>
                ) : (
                  <>
                    {filteredBookings.map((b) => {
                      const totalAmt = Number(b.total_amount ?? 0);
                      const salonFee = Math.max(0, Number(b.subtotal ?? totalAmt) - Number(b.offer_discount ?? 0));
                      const serviceList = Array.isArray(b.services)
                        ? b.services.map((s: any) => s.name).join(", ")
                        : "Service";
                      return (
                        <tr key={b.id} className="border-b border-border hover:bg-muted/20">
                          <td className="px-6 py-3 text-xs font-mono text-muted-foreground">
                            {b.id.slice(0, 8).toUpperCase()}
                          </td>
                          <td className="px-6 py-3 text-sm">
                            <p className="font-medium text-foreground">
                              {b.customers?.full_name || "Customer"}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {b.customers?.phone || b.customers?.email || ""}
                            </p>
                          </td>
                          <td className="px-6 py-3 text-sm text-foreground">
                            <p>{b.booking_date}</p>
                            <p className="text-xs text-muted-foreground">{b.booking_time}</p>
                          </td>
                          <td className="px-6 py-3 text-xs text-muted-foreground max-w-[220px] truncate">
                            {serviceList}
                          </td>
                          <td className="px-6 py-3 text-xs">
                            <span className="inline-flex items-center rounded-full bg-green-500/15 px-2.5 py-0.5 font-semibold text-green-500 uppercase">
                              {b.payment_status || "paid"} ({b.payment_method || "online"})
                            </span>
                          </td>
                          <td className="px-6 py-3 text-right text-sm font-semibold text-primary">
                            ₹{salonFee.toLocaleString("en-IN")}
                          </td>
                          <td className="px-6 py-3 text-right text-sm font-bold text-foreground">
                            ₹{totalAmt.toLocaleString("en-IN")}
                          </td>
                        </tr>
                      );
                    })}
                    {/* Grand Total Footer Row */}
                    <tr className="bg-muted/40 font-bold">
                      <td colSpan={5} className="px-6 py-4 text-right text-sm uppercase tracking-wider text-foreground">
                        Total ({filteredBookings.length} bookings)
                      </td>
                      <td className="px-6 py-4 text-right text-base text-primary">
                        ₹{totals.salonAmount.toLocaleString("en-IN")}
                      </td>
                      <td className="px-6 py-4 text-right text-base text-foreground">
                        ₹{totals.totalPaid.toLocaleString("en-IN")}
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Enlarged QR Modal */}
      {showQrModal && salon?.upi_scanner_url && (
        <div
          onClick={() => setShowQrModal(false)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl p-4 max-w-sm w-full" onClick={(e) => e.stopPropagation()}>
            <img src={salon.upi_scanner_url} alt="UPI QR" className="w-full h-auto object-contain rounded-lg" />
            <Button className="w-full mt-3" onClick={() => setShowQrModal(false)}>
              Close
            </Button>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};

export default SalonPaymentDetailPage;
