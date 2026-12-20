"use client";

import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { PageTitle } from "@/components/ui";
import { RequestList } from "@/components/RequestList";
import { SignedInOnly } from "@/components/SignedInOnly";

export default function IncomingRequestsPage() {
  return (
    <SignedInOnly>
      <IncomingRequestsView />
    </SignedInOnly>
  );
}

function IncomingRequestsView() {
  const rows = useQuery(api.requests.listIncoming);
  return (
    <>
      <PageTitle title="Incoming requests" subtitle="Neighbors asking to borrow your tools." />
      <RequestList rows={rows} viewer="owner" empty="No one has asked to borrow your tools yet." />
    </>
  );
}
