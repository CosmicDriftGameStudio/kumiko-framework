export const SERVICE_DESK_TENANT_ID = "00000000-0000-4000-8000-000000000001";
export const SERVICE_DESK_ADMIN_EMAIL = "admin@service-desk.test";
export const SERVICE_DESK_ADMIN_PASSWORD = "service-desk-demo";

export const SERVICE_DESK_TICKET_SUBJECTS = [
  "Printer on floor 3",
  "VPN access",
  "Billing export",
] as const;

export function ticketNumberAt(index: number): string {
  return `T-${1041 + index}`;
}
