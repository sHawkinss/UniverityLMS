import { useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { BarChart3, BookOpen, KeyRound, UserCheck, Users } from 'lucide-react'
import { CourseOutlineLayout } from '../materials/CourseOutlineLayout'
import { PortalShell } from './PortalShell'
import { PortalTopbar } from './Topbar'
import { adminNavigation } from './adminNavigation'
import '../../features/admin/admin.css'

const quickAccessIcons = {
  users: Users,
  book: BookOpen,
  enroll: UserCheck,
  lock: KeyRound,
  chart: BarChart3,
}
const [dashboard, ...shortcuts] = adminNavigation
const sidebarMediaQuery = '(min-width: 861px)'

function useCurrentAdminPage() {
  const { pathname } = useLocation()
  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '')
  return adminNavigation.find((item) => item.path === normalizedPath) ?? dashboard
}

function subscribeToSidebarWidth(onChange) {
  const media = window.matchMedia(sidebarMediaQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function hasSidebarWidth() {
  return typeof window === 'undefined' || window.matchMedia(sidebarMediaQuery).matches
}

export default function AdminShell() {
  const current = useCurrentAdminPage()

  return (
    <PortalShell
      portal="admin"
      header={(
        <PortalTopbar
          home={dashboard.path}
          navigationLabel="Administration"
          accountLabel="Admin"
        >
          <Link to={dashboard.path} aria-current={current === dashboard ? 'page' : undefined}>
            {dashboard.label}
          </Link>
        </PortalTopbar>
      )}
    />
  )
}

export function AdminWorkspaceLayout({ titleDetail, actions, sidebarDetails, contentClassName, children }) {
  const current = useCurrentAdminPage()
  const wide = useSyncExternalStore(subscribeToSidebarWidth, hasSidebarWidth, () => true)
  const [outlineOpen, setOutlineOpen] = useState(hasSidebarWidth)

  return (
    <CourseOutlineLayout
      outlineTitle="Quick access"
      outlineOpen={outlineOpen}
      outlineDetails={wide ? sidebarDetails : undefined}
      onToggleOutline={() => setOutlineOpen((open) => !open)}
      renderHeading={(toggle) => (
        <header className="admin-page-heading">
          <div className="admin-heading-main">
            {toggle}
            <div className="admin-heading-title">
              <h1>{current.label}</h1>
              {titleDetail}
            </div>
          </div>
          {actions && <div className="admin-heading-actions">{actions}</div>}
        </header>
      )}
      outline={(
        <nav className="course-outline-nav admin-quick-access-nav" aria-label="Quick access">
          <ul>
            {shortcuts.map((item) => {
              const ShortcutIcon = quickAccessIcons[item.icon]
              return (
                <li key={item.path}>
                  <Link to={item.path} aria-current={current === item ? 'page' : undefined}>
                    <ShortcutIcon size={17} aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      )}
    >
      <div className={contentClassName ? `admin-route-content ${contentClassName}` : 'admin-route-content'}>
        {children}
        {!wide && sidebarDetails}
      </div>
    </CourseOutlineLayout>
  )
}
