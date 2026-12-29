import type { Metadata } from "next";
import "./globals.css";
import PeriodRuntime from "./components/PeriodRuntime";
import {cookies} from "next/headers";
import {documentContext} from "./lib/period-server";
import CustomCheckboxFields from "./components/CustomCheckboxFields";
import PlannerAttachmentEnhancer from "./components/PlannerAttachmentEnhancer";
import SeniorFinalSpreadEnhancer from "./components/SeniorFinalSpreadEnhancer";
import SeniorSpreadCountEnhancer from "./components/SeniorSpreadCountEnhancer";
import PlannerSaveStatus from "./components/PlannerSaveStatus";
import PlannerDesktopEnhancer from "./components/PlannerDesktopEnhancer";
import DashboardProgressEnhancer from "./components/DashboardProgressEnhancer";
import DashboardLiveHeader from "./components/DashboardLiveHeader";
import DashboardCalendar from "./components/DashboardCalendar";
import DashboardMission from "./components/DashboardMission";
import DashboardRouteDesign from "./components/DashboardRouteDesign";
import DashboardFirstPageDesign from "./components/DashboardFirstPageDesign";
import DashboardNavigationFix from "./components/DashboardNavigationFix";
import StudentAssignmentEnhancer from "./components/StudentAssignmentEnhancer";
import TutorSpreadReview from "./components/TutorSpreadReview";
import AdminCalendarLinkEnhancer from "./components/AdminCalendarLinkEnhancer";
import AdminSpreadLinkEnhancer from "./components/AdminSpreadLinkEnhancer";
import AdminSpreadTextEditor from "./components/AdminSpreadTextEditor";
import RoleAccessControl from "./components/RoleAccessControl";
import PlannerServerSync from "./components/PlannerServerSync";
import TeacherReadOnlyGuard from "./components/TeacherReadOnlyGuard";

export const metadata: Metadata = {
  title: "Живая планёрка МАРС",
  description: "Цифровая планёрка ученика МАРС"
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // The login form still renders without a database session or client JS.
  const jar=cookies();
  const context=jar.has("mars_session")||jar.has("mars_staff_session")||jar.has("mars_admin_session")
    ? await documentContext().catch(()=>null):null;
  return (
    <html lang="ru">
      <body>
        <PeriodRuntime context={context}>
        <RoleAccessControl />
        <PlannerServerSync />
        <TeacherReadOnlyGuard />
        <CustomCheckboxFields />
        <PlannerAttachmentEnhancer />
        <SeniorSpreadCountEnhancer />
        <SeniorFinalSpreadEnhancer />
        <PlannerSaveStatus />
        <PlannerDesktopEnhancer />
        <DashboardProgressEnhancer />
        <DashboardLiveHeader />
        <DashboardCalendar />
        <DashboardMission />
        <DashboardRouteDesign />
        <DashboardFirstPageDesign />
        <DashboardNavigationFix />
        <StudentAssignmentEnhancer />
        <TutorSpreadReview />
        <AdminCalendarLinkEnhancer />
        <AdminSpreadLinkEnhancer />
        <AdminSpreadTextEditor />
        {children}
        </PeriodRuntime>
      </body>
    </html>
  );
}
