import { useEffect, useState } from 'react';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiLogoutBoxRLine from 'open-design-ui/icons/logout-box-r-line';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '../../store/useAppStore';
import { isStudioAuthenticated } from '../../utils/studioAuth';

// The only account UI in Night TV: Ricci's own studio session.
export function StudioAccountMenu() {
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => { void isStudioAuthenticated(true).then(setAuthed); }, []);
  if (authed === null) return null;
  if (!authed) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    return (
      <Button
        type="button"
        variant="secondary"
        size="xs"
        className="otv-row1-signin-btn"
        icon={<RiLoginBoxLine size={12} aria-hidden="true" />}
        data-testid="studio-signin-btn"
        onClick={() => window.location.assign(`/studio/login?next=${next}`)}
      >
        <span className="otv-row1-btn-label">{isZh ? '登录 Night TV' : 'Sign in to Night TV'}</span>
      </Button>
    );
  }
  return (
    <div className="otv-row1-account-group" data-testid="studio-account-menu">
      <span className="otv-row1-cost-amount" data-testid="studio-signed-in">
        {isZh ? 'Night TV 已登录' : 'Night TV signed in'}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        icon={<RiLogoutBoxRLine size={12} aria-hidden="true" />}
        data-testid="studio-signout-btn"
        onClick={() => window.location.assign('/studio/logout')}
      >
        <span className="otv-row1-btn-label">{isZh ? '退出' : 'Sign out'}</span>
      </Button>
    </div>
  );
}
