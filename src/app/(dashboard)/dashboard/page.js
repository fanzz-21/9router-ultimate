import OverviewPageClient from "./OverviewPageClient";

// The dashboard home is the overview. The endpoint & key settings that used to
// render here now live at /dashboard/endpoint.
export default function DashboardPage() {
  return (
    <div className="mx-auto w-full max-w-screen-2xl min-w-0 px-0 sm:px-2 lg:px-4">
      <OverviewPageClient />
    </div>
  );
}
