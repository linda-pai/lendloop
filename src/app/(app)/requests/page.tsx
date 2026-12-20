"use client";

import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { PageTitle } from "@/components/ui";
import { RequestList } from "@/components/RequestList";
import { SignedInOnly } from "@/components/SignedInOnly";

export default function MyRequestsPage() {
  return (
    <SignedInOnly>
      <MyRequestsView />
    </SignedInOnly>
  );
}

function MyRequestsView() {
  const rows = useQuery(api.requests.listMine);
  return (
    <>
      <PageTitle title="My requests" subtitle="Tools you asked to borrow." />
      <RequestList rows={rows} viewer="borrower" empty="You haven't requested any tools yet." />
    </>
  );
}
