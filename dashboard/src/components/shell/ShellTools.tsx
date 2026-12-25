import { CircleHelp, Search } from 'lucide-react';
import type { NoticeInput } from '../../lib/notifications';
import { shortcutLabel, type Destination } from '../../lib/search';
import { ThemeButton } from '../ThemeButton';
import { AccountMenu } from './AccountMenu';
import { Notifications } from './Notifications';
import { isMac } from './platform';
import './shell.css';

interface ShellToolsProps extends NoticeInput {
  onSearch: () => void;
  onHelp: () => void;
  onOpenDestination: (to: Destination) => void;
}

/**
 * Search, help, light or dark, notifications and the account. The header shows them. On the Presenter, which has no
 * header, the sidebar does, so that they are on every page.
 */
export function ShellTools({ onSearch, onHelp, onOpenDestination, ...input }: ShellToolsProps) {
  return (
    <div className="sh-tools">
      <button type="button" className="sh-tool sh-wide" aria-haspopup="dialog" aria-label="Search" aria-keyshortcuts="Control+K Meta+K" onClick={onSearch}>
        <Search size={16} aria-hidden />
        <span className="sh-text">Search</span>
        <kbd aria-hidden>{shortcutLabel(isMac())}</kbd>
      </button>
      <button type="button" className="sh-tool" aria-haspopup="dialog" aria-label="Help for this page" onClick={onHelp}>
        <CircleHelp size={17} aria-hidden />
        <span className="sh-text">Help</span>
      </button>
      <ThemeButton />
      <Notifications {...input} onOpenDestination={onOpenDestination} />
      <AccountMenu />
    </div>
  );
}
