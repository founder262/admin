import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi } from "@/utils/adminApi";
import { CalendarDays, Eye, IndianRupee, Search, Store, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

const toDateStr = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];

const SalonPaymentsPage = () => {
  const navigate = useNavigate();
  const today = toDateStr(new Date());
  const thirtyDaysAgo = toDateStr(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));

  const [fromDate, setFromDate] = useState(thirtyDaysAgo);
  const [toDate, setToDate] = useState(today);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [bookings, setBookings] = useState<any[]>([]);
  const [salons, setSalons] = useState<any[]>([]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [bookingsData, salonsData] = await Promise.all([
          adminApi.fetch("bookings", "*, salons(*), customers(full_name, phone)"),
          adminApi.fetch("salons", "*"),
        ]);
        setBookings(bookingsData || []);
        setSalons(salonsData || []);
      } catch (err) {
        console.error("Failed to load salon payments:", err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const salonSummaries = useMemo(() => {
    const salonMap = new Map<string, any>();
    salons.forEach((s) => salonMap.set(s.id, s));

    const grouped = new Map<
      string,
      {
        salonId: string;
        salonName: string;
        address: string;
        ownerName: string;
        upiNumber: string;
        bookingsCount: number;
        totalAmount: number;
        salonFeeAmount: number;
      }
    >();

    for (const b of bookings) {
      // Only include confirmed/paid slot bookings (exclude cancelled & uncompleted pending_payment)
      if (b.status === "cancelled" || b.status === "rejected" || b.status === "pending_payment") continue;
      if (b.payment_method === "razorpay" && b.payment_status === "pending") continue;

      const bDate = b.booking_date || "";
      if (fromDate && bDate < fromDate) continue;
      if (toDate && bDate > toDate) continue;

      const salon = b.salons || salonMap.get(b.salon_id) || {};
      const salonId = b.salon_id;
      if (!salonId) continue;

      const totalAmt = Number(b.total_amount ?? 0);
      const salonFee = Math.max(0, Number(b.subtotal ?? totalAmt) - Number(b.offer_discount ?? 0));

      const existing = grouped.get(salonId);
      if (existing) {
        existing.bookingsCount += 1;
        existing.totalAmount += totalAmt;
        existing.salonFeeAmount += salonFee;
      } else {
        grouped.set(salonId, {
          salonId,
          salonName: salon.name || "Salon",
          address: (salon.address || "").split("|||")[0],
          ownerName: salon.account_holder_name || "Salon Owner",
          upiNumber: salon.upi_number || "—",
          bookingsCount: 1,
          totalAmount: totalAmt,
          salonFeeAmount: salonFee,
        });
      }
    }

    return Array.from(grouped.values())
      .filter(
        (item) =>
          item.salonName.toLowerCase().includes(search.toLowerCase()) ||
          item.ownerName.toLowerCase().includes(search.toLowerCase()) ||
          item.upiNumber.toLowerCase().includes(search.toLowerCase())
      )
      .sort((a, b) => b.totalAmount - a.totalAmount);
  }, [bookings, salons, fromDate, toDate, search]);

  const grandTotalAmount = useMemo(
    () => salonSummaries.reduce((sum, s) => sum + s.totalAmount, 0),
    [salonSummaries]
  );
  const grandTotalSalonFee = useMemo(
    () => salonSummaries.reduce((sum, s) => sum + s.salonFeeAmount, 0),
    [salonSummaries]
  );
  const totalBookingsCount = useMemo(
    () => salonSummaries.reduce((sum, s) => sum + s.bookingsCount, 0),
    [salonSummaries]
  );

  const setPreset = (daysBack: number | "all") => {
    if (daysBack === "all") {
      setFromDate("");
      setToDate("");
      return;
    }
    const end = new Date();
    const start = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
    setFromDate(toDateStr(start));
    setToDate(toDateStr(end));
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <Wallet className="h-6 w-6 text-primary" />
              Salon Payments
            </h1>
            <p className="text-muted-foreground mt-1">
              View slot bookings and payout totals per salon for a selected date range
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setPreset(0)}>
              Today
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPreset(7)}>
              Last 7 Days
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPreset(30)}>
              Last 30 Days
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPreset("all")}>
              All Time
            </Button>
          </div>
        </div>

        {/* Date-Range & Search Filters */}
        <div className="rounded-xl border border-border bg-card p-4 grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5 text-primary" />
              From Date
            </Label>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5 text-primary" />
              To Date
            </Label>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2 space-y-1.5">
            <Label className="text-xs font-semibold">Search Salon / Owner / UPI</Label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search salon name, owner, UPI..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground uppercase tracking-wider font-medium">
              Salons With Bookings
            </p>
            <p className="text-2xl font-bold text-foreground mt-1">{salonSummaries.length}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{totalBookingsCount} total slot bookings</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground uppercase tracking-wider font-medium">
              Total Collected (incl. Fee)
            </p>
            <p className="text-2xl font-bold text-foreground mt-1 flex items-center">
              <IndianRupee className="h-5 w-5" />
              {grandTotalAmount.toLocaleString("en-IN")}
            </p>
          </div>
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
            <p className="text-xs text-primary uppercase tracking-wider font-semibold">
              Total Salon Service Amount
            </p>
            <p className="text-2xl font-bold text-primary mt-1 flex items-center">
              <IndianRupee className="h-5 w-5" />
              {grandTotalSalonFee.toLocaleString("en-IN")}
            </p>
          </div>
        </div>

        {/* Salons Table */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Salon
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Owner / UPI
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Slot Bookings
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Salon Amount
                  </th>
                  <th className="text-left text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Total Paid
                  </th>
                  <th className="text-right text-xs font-medium text-muted-foreground uppercase tracking-wider px-6 py-3">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-muted-foreground">
                      Loading salon payments...
                    </td>
                  </tr>
                ) : salonSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-muted-foreground">
                      No booked salon payments found in the selected date range.
                    </td>
                  </tr>
                ) : (
                  salonSummaries.map((s) => (
                    <tr key={s.salonId} className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center text-primary shrink-0">
                            <Store className="h-4 w-4" />
                          </div>
                          <div>
                            <p className="font-semibold text-card-foreground">{s.salonName}</p>
                            <p className="text-xs text-muted-foreground line-clamp-1 max-w-[240px]">
                              {s.address}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-sm">
                        <p className="font-medium text-foreground">{s.ownerName}</p>
                        <p className="text-xs text-muted-foreground">UPI: {s.upiNumber}</p>
                      </td>
                      <td className="px-6 py-4 text-sm font-semibold text-foreground">
                        {s.bookingsCount}
                      </td>
                      <td className="px-6 py-4 text-sm font-bold text-primary">
                        ₹{s.salonFeeAmount.toLocaleString("en-IN")}
                      </td>
                      <td className="px-6 py-4 text-sm font-bold text-foreground">
                        ₹{s.totalAmount.toLocaleString("en-IN")}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          onClick={() => {
                            const params = new URLSearchParams();
                            if (fromDate) params.set("from", fromDate);
                            if (toDate) params.set("to", toDate);
                            navigate(`/salon-payments/${s.salonId}?${params.toString()}`);
                          }}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View Details
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
};

export default SalonPaymentsPage;
