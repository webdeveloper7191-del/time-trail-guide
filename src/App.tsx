import { useEffect } from "react";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "./theme/ThemeProvider";
import ResetPassword from "./pages/ResetPassword";
import { AuthReturn } from "./components/payroll/AuthReturn";
import { DemandProvider } from "./contexts/DemandContext";
import { AwardConfigProvider } from "./contexts/AwardConfigContext";
import { OvertimeRulesProvider } from "./contexts/OvertimeRulesContext";
import { startScheduledExportRunner } from "./components/reports/scheduledExportRunner";
import Index from "./pages/Index";
import TimesheetSettings from "./pages/TimesheetSettings";
import RosterSettings from "./pages/RosterSettings";
import TimesheetAdmin from "./pages/TimesheetAdmin";
import EmployeePortal from "./pages/EmployeePortal";
import RosterScheduler from "./pages/RosterScheduler";
import StaffList from "./pages/StaffList";
import StaffDetail from "./pages/StaffDetail";
import AddStaffManual from "./pages/AddStaffManual";
import PaperlessOnboarding from "./pages/PaperlessOnboarding";
import AgencyPortal from "./pages/AgencyPortal";
import AgencyPartnerAdmin from "./pages/AgencyPartnerAdmin";
import PerformanceManagement from "./pages/PerformanceManagement";
import RecognitionPage from "./pages/RecognitionPage";
import RecruitmentPage from "./pages/RecruitmentPage";
import FormBuilder from "./pages/FormBuilder";
import MyTasksDashboard from "./pages/MyTasksDashboard";
import DatabaseDocumentation from "./pages/DatabaseDocumentation";
import SRSDocumentation from "./pages/SRSDocumentation";
import RequirementsTraceabilityMatrix from "./pages/RequirementsTraceabilityMatrix";
import AgencyIntegrationApiDocs from "./pages/AgencyIntegrationApiDocs";
import TimesheetSettingsLogicDocs from "./pages/TimesheetSettingsLogicDocs";
import LocationManagement from "./pages/LocationManagement";
import ReportsPage from "./pages/ReportsPage";
import LeaveAccrualsHub from "./pages/LeaveAccrualsHub";
import PayrollHub from "./pages/PayrollHub";
import PayrollSettings from "./pages/PayrollSettings";
import LeaveHub from "./pages/LeaveHub";
import MasterDataHub from "./pages/MasterDataHub";
import UserPermissions from "./pages/UserPermissions";
import PlatformAdmin from "./pages/PlatformAdmin";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

import { GlobalUpgradeSurfaces } from "@/components/settings/billing/GlobalUpgradeSurfaces";

const App = () => {
  useEffect(() => startScheduledExportRunner(), []);
  return (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider defaultMode="light">
      <DemandProvider>
        <AwardConfigProvider>
          <OvertimeRulesProvider>
            <TooltipProvider>
              <Sonner />
              <BrowserRouter>
                <AuthReturn />
                <Routes>
                  <Route path="/" element={<Index />} />
                  <Route path="/settings" element={<TimesheetSettings />} />
                  <Route path="/settings/roster" element={<RosterSettings />} />
                  <Route path="/timesheet-admin" element={<TimesheetAdmin />} />
                  <Route path="/employee-portal" element={<EmployeePortal />} />
                  <Route path="/roster" element={<RosterScheduler />} />
                  <Route path="/workforce" element={<StaffList />} />
                  <Route path="/workforce/new" element={<AddStaffManual />} />
                  <Route path="/workforce/onboarding" element={<PaperlessOnboarding />} />
                  <Route path="/workforce/:id" element={<StaffDetail />} />
                  <Route path="/agency" element={<AgencyPortal />} />
                  <Route path="/settings/agency-partners" element={<AgencyPartnerAdmin />} />
                  <Route path="/performance" element={<PerformanceManagement />} />
                  <Route path="/performance/:tab" element={<PerformanceManagement />} />
                  <Route path="/recognition" element={<RecognitionPage />} />
                  <Route path="/recruitment" element={<RecruitmentPage />} />
                  <Route path="/forms" element={<FormBuilder />} />
                  <Route path="/my-tasks" element={<MyTasksDashboard />} />
                  <Route path="/docs/database" element={<DatabaseDocumentation />} />
                  <Route path="/docs/srs" element={<SRSDocumentation />} />
                  <Route path="/docs/rtm" element={<RequirementsTraceabilityMatrix />} />
                  <Route path="/docs/agency-api" element={<AgencyIntegrationApiDocs />} />
                  <Route path="/docs/timesheet-logic" element={<TimesheetSettingsLogicDocs />} />
                  <Route path="/locations" element={<LocationManagement />} />
                  <Route path="/reports" element={<ReportsPage />} />
                  <Route path="/leave-accruals" element={<LeaveAccrualsHub />} />
                  <Route path="/leave" element={<LeaveHub />} />
                  <Route path="/payroll" element={<PayrollHub />} />
                  <Route path="/settings/payroll" element={<PayrollSettings />} />
                  <Route path="/reset-password" element={<ResetPassword />} />
                  <Route path="/settings/master-data" element={<MasterDataHub />} />
                  <Route path="/settings/permissions" element={<UserPermissions />} />
                  <Route path="/admin/platform" element={<PlatformAdmin />} />

                  {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                  <Route path="*" element={<NotFound />} />
                </Routes>
                <GlobalUpgradeSurfaces />
              </BrowserRouter>
            </TooltipProvider>
          </OvertimeRulesProvider>
        </AwardConfigProvider>
      </DemandProvider>
    </ThemeProvider>
  </QueryClientProvider>
  );
};

export default App;
