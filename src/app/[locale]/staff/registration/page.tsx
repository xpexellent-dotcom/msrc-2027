import { StaffPage } from "@/features/staff-portal/staff-page";
export default async function Page({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  return <StaffPage params={params} screen="registration" pendingRegistrationOnly={(await searchParams).status === "pending_approval"} />;
}
