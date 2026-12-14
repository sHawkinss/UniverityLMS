import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AppShell } from "../components/layout/AppShell";
import { InstructorShell } from "../components/layout/InstructorShell";
import AuthenticationPage from "../features/auth/AuthenticationPage";
import LoginPage from "../features/auth/LoginPage";
import { ProtectedRoute, HomeRedirect } from "../features/auth/SessionControls";
import { DashboardPage } from "../pages/student/DashboardPage";
import { MyCoursesPage } from "../pages/student/MyCoursesPage";
import { CourseDetailsPage } from "../pages/student/CourseDetailsPage";
import { StudentCourseOutlinePreferences } from "../pages/student/StudentCourseLayout";
import { CourseActivitiesPage } from "../pages/student/CourseActivitiesPage";
import { CourseMaterialsPage } from "../pages/student/CourseMaterialsPage";
import { CourseAssistantPage } from "../pages/student/CourseAssistantPage";
import { MyAssignmentsPage } from "../pages/student/MyAssignmentsPage";
import { AssignmentDetailsPage } from "../pages/student/AssignmentDetailsPage";
import { QuizListPage } from "../pages/student/quizzes/QuizListPage";
import { QuizInstructionsPage } from "../pages/student/quizzes/QuizInstructionsPage";
import { TakeQuizPage } from "../pages/student/quizzes/TakeQuizPage";
import { QuizResultPage } from "../pages/student/quizzes/QuizResultPage";
import { AnnouncementsPage } from "../pages/student/communication/AnnouncementsPage";
import { AnnouncementDetailsPage } from "../pages/student/communication/AnnouncementDetailsPage";
import { MessagesPage } from "../pages/student/communication/MessagesPage";
import { GlobalSearchPage } from "../pages/student/GlobalSearchPage";
import { NotFoundPage } from "../pages/NotFoundPage";

// Instructor Workspace Pages (I01 - I05)
import { InstructorDashboardPage } from "../pages/instructor/InstructorDashboardPage";
import { InstructorCourseDetailsPage, InstructorCourseIndex, InstructorCourseOverview } from "../pages/instructor/InstructorCourseDetailsPage";
import { InstructorCatalogRedirect, InstructorResourceRedirect, InstructorSectionRedirect } from "../pages/instructor/InstructorLegacyRoutes";
import { InstructorMaterialsPage } from "../pages/instructor/InstructorMaterialsPage";
import { InstructorAssignmentsPage } from "../pages/instructor/InstructorAssignmentsPage";
import { InstructorAssignmentDetailsPage } from "../pages/instructor/InstructorAssignmentDetailsPage";
import { InstructorQuizzesPage } from "../pages/instructor/InstructorQuizzesPage";
import { InstructorQuizBuilderPage } from "../pages/instructor/InstructorQuizBuilderPage";
import { InstructorQuizResultsPage } from "../pages/instructor/InstructorQuizResultsPage";
import { InstructorStudentsPage } from "../pages/instructor/InstructorStudentsPage";
import { InstructorAnnouncementsPage } from "../pages/instructor/communication/InstructorAnnouncementsPage";
import { InstructorCreateAnnouncementPage } from "../pages/instructor/communication/InstructorCreateAnnouncementPage";
import { InstructorAnnouncementDetailsPage } from "../pages/instructor/communication/InstructorAnnouncementDetailsPage";
import { InstructorMessagesPage } from "../pages/instructor/communication/InstructorMessagesPage";

// Admin Workspace & Error Pages (từ nhánh Phuc)
import AdminShell from "../components/layout/AdminShell";
import AdminDashboard from "../features/admin/AdminDashboard";
import UserManagement from "../features/admin/users/UserManagement";
import CourseManagement from "../features/admin/courses/CourseManagement";
import EnrollmentManagement from "../features/admin/enrollments/EnrollmentManagement";
import PasswordResetManagement from "../features/admin/password-resets/PasswordResetManagement";
import StatisticsManagement from "../features/admin/statistics/StatisticsManagement";
import ForbiddenPage from "../features/errors/ForbiddenPage";

export const AppRouter = () => {
  return (
    <BrowserRouter>
      <Routes>
        {/* Entry & Auth Routes */}
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<LoginPage />} />
        <Route path="/support" element={<LoginPage />} />
        <Route element={<ProtectedRoute allowPasswordChange />}>
          <Route path="/change-password" element={<AuthenticationPage />} />
        </Route>

        {/* Student Workspace Routes */}
        <Route element={<StudentCourseOutlinePreferences />}>
          <Route element={<ProtectedRoute roles={["Student"]} revalidateOnSamePath={false} revalidateInBackground />}>
            <Route path="/student" element={<AppShell />}>
              <Route index element={<Navigate to="courses" replace />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="courses" element={<MyCoursesPage />} />
              <Route path="courses/:courseId" element={<CourseDetailsPage />}>
                <Route index element={<CourseActivitiesPage key="content" view="content" />} />
                <Route path="assignments" element={<CourseActivitiesPage key="assignments" view="assignments" />} />
                <Route path="quizzes" element={<CourseActivitiesPage key="quizzes" view="quizzes" />} />
                <Route path="announcements" element={<AnnouncementsPage />} />
                <Route path="materials" element={<CourseMaterialsPage inCourse />} />
                <Route path="assistant" element={<CourseAssistantPage />} />
              </Route>
              <Route path="assignments" element={<MyAssignmentsPage />} />
              <Route path="assignments/:assignmentId" element={<AssignmentDetailsPage />} />

              {/* S03: Quiz Assessment Routes */}
              <Route path="quizzes" element={<QuizListPage />} />
              <Route path="quizzes/:quizId" element={<QuizInstructionsPage />} />
              <Route path="quizzes/:quizId/attempt" element={<TakeQuizPage />} />
              <Route path="quiz-attempts/:attemptId/result" element={<QuizResultPage />} />

              {/* S04: Student Communication Routes */}
              <Route path="announcements" element={<AnnouncementsPage />} />
              <Route path="announcements/:announcementId" element={<AnnouncementDetailsPage />} />
              <Route path="messages" element={<MessagesPage />} />
              <Route path="messages/:userId" element={<MessagesPage />} />

              {/* S05: Search */}
              <Route path="search" element={<GlobalSearchPage />} />
            </Route>
          </Route>
        </Route>

        {/* Instructor Workspace Routes */}
        <Route element={<ProtectedRoute roles={["Instructor"]} revalidateInBackground />}>
          <Route path="/instructor" element={<InstructorShell />}>
            <Route index element={<InstructorCatalogRedirect />} />
            <Route path="dashboard" element={<InstructorDashboardPage />} />
            <Route path="courses" element={<InstructorCatalogRedirect />} />
            <Route path="courses/:courseId" element={<InstructorCourseDetailsPage />}>
              <Route index element={<InstructorCourseIndex />} />
              <Route path="overview" element={<InstructorCourseOverview />} />
              <Route path="materials" element={<InstructorMaterialsPage />} />
              <Route path="assignments" element={<InstructorAssignmentsPage />} />
              <Route path="assignments/:assignmentId" element={<InstructorAssignmentDetailsPage />} />
              <Route path="quizzes" element={<InstructorQuizzesPage />} />
              <Route path="quizzes/new" element={<InstructorQuizBuilderPage />} />
              <Route path="quizzes/:quizId/edit" element={<InstructorQuizBuilderPage />} />
              <Route path="quizzes/:quizId/results" element={<InstructorQuizResultsPage />} />
              <Route path="students" element={<InstructorStudentsPage />} />
              <Route path="announcements" element={<InstructorAnnouncementsPage />} />
              <Route path="announcements/new" element={<InstructorCreateAnnouncementPage />} />
              <Route path="announcements/:announcementId" element={<InstructorAnnouncementDetailsPage />} />
            </Route>
            <Route path="messages" element={<InstructorMessagesPage />} />
            <Route path="messages/:userId" element={<InstructorMessagesPage />} />

            <Route path="classes" element={<InstructorSectionRedirect />} />
            <Route path="classes/:courseId" element={<InstructorSectionRedirect />} />
            <Route path="classes/:courseId/students" element={<InstructorSectionRedirect section="students" defaultView="gradebook" />} />
            <Route path="materials" element={<InstructorSectionRedirect section="materials" />} />
            <Route path="assignments" element={<InstructorSectionRedirect section="assignments" />} />
            <Route path="assignments/:assignmentId" element={<InstructorResourceRedirect type="assignment" />} />
            <Route path="quizzes" element={<InstructorSectionRedirect section="quizzes" />} />
            <Route path="quizzes/new" element={<InstructorSectionRedirect section="quizzes/new" />} />
            <Route path="quizzes/:quizId/edit" element={<InstructorResourceRedirect type="quizEditor" />} />
            <Route path="quizzes/:quizId/results" element={<InstructorResourceRedirect type="quizResults" />} />
            <Route path="monitoring" element={<InstructorSectionRedirect section="students" defaultView="gradebook" />} />
            <Route path="announcements" element={<InstructorSectionRedirect section="announcements" />} />
            <Route path="announcements/new" element={<InstructorSectionRedirect section="announcements/new" />} />
            <Route path="announcements/:announcementId" element={<InstructorResourceRedirect type="announcement" />} />
          </Route>
        </Route>

        {/* Admin Workspace Routes */}
        <Route element={<ProtectedRoute roles={["Administrator"]} />}>
          <Route path="/admin" element={<AdminShell />}>
            <Route index element={<AdminDashboard />} />
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="statistics" element={<StatisticsManagement />} />
            <Route path="users" element={<UserManagement />} />
            <Route path="courses" element={<CourseManagement />} />
            <Route path="enrollments" element={<EnrollmentManagement />} />
            <Route path="password-resets" element={<PasswordResetManagement />} />
          </Route>
        </Route>

        {/* Error Pages */}
        <Route path="/403" element={<ForbiddenPage />} />
        <Route path="/forbidden" element={<ForbiddenPage />} />
        <Route path="/404" element={<NotFoundPage />} />
        <Route path="/not-found" element={<NotFoundPage />} />

        {/* Fallback 404 */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
};
