# Stitch screen coverage

This is a code-backed inventory of the current screens and portal workflows, not a claim that every one of the 46 supplied Stitch mockups is pixel-identically reproduced. The main shell and original discovery/checkout UI remain in `src/App.jsx`; newer portal pages are extracted into `src/portals/`.

| Workflow / screen | Status | Implementation |
| --- | --- | --- |
| Landing / featured hotels | Implemented | `HomePage` in `src/App.jsx` |
| Hotel search, filters, listing | Implemented | `HotelsPage` in `src/App.jsx` |
| Hotel details, date/guest availability, room selection | Implemented | `HotelPage` in `src/App.jsx` |
| Guest/manager registration and login | Implemented | `AuthPage` in `src/App.jsx` |
| Mock payment checkout and confirmation | Implemented | `PaymentPage`, `ConfirmationPage` in `src/App.jsx` |
| Customer booking list and cancellation | Implemented | `BookingsPage` in `src/App.jsx` |
| Customer dashboard | Implemented | `src/portals/customer/CustomerDashboardPage.jsx` |
| Customer booking details | Implemented | `src/portals/customer/BookingDetailPage.jsx` |
| Customer profile and notifications | Implemented | `ProfilePage`, `NotificationsMenu` in `src/App.jsx` |
| Manager overview and hotel profile | Implemented | `ManagerPortal` and `ManagerHotelProfile` in `src/App.jsx` |
| Manager room-type create/edit/delete safety | Implemented | `ManagerPortal`, `src/portals/manager/RoomTypeManagement.jsx` |
| Manager multi-unit inventory | Implemented | `ManagerPortal`, Room Management API |
| Manager date availability and rate calendar | Implemented | `src/portals/manager/RoomCalendar.jsx` |
| Manager reservation list/details | Implemented | `ReservationsTable`, `src/portals/manager/ReservationDetailsPage.jsx` |
| Manager report/chart and CSV export | Implemented | `ReportPanel`, `RevenueChart.jsx` |
| Admin overview, hotel decisions/list | Implemented | `AdminPortal`, `HotelApprovalTable` in `src/App.jsx` |
| Admin hotel detail/review | Implemented | `src/portals/admin/HotelDetailsPage.jsx` |
| Admin user list/role changes | Implemented | `AdminPortal` in `src/App.jsx` |
| Admin user details/history | Implemented | `src/portals/admin/UserDetailsPage.jsx` |
| Admin activity and platform analytics | Implemented | `AdminPortal`, `PlatformBookings`, `ReportPanel` in `src/App.jsx` |
| Admin system settings | Implemented, read-only | `src/portals/admin/SystemSettingsPage.jsx` |
| PDF/Excel export | Not implemented | Booking/report export is CSV |
| Password reset / email verification | Not implemented | No email delivery provider is configured |
| External payment processing | Not implemented | Mock provider only; no card data is collected |
| External channel-manager inventory sync | Not implemented | Calendar overrides are stored in GrandStay only |
| Full parity with all supplied Stitch mockups | Partial | Continue comparing the supplied `design` bundle screen-by-screen |
