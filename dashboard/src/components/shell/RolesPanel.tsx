import { useContext } from 'react';
import { AccessContext } from '../../hooks/useAccess';
import { PERMISSIONS, PERMISSION_TEXT, permissionRows, roleName } from '../../lib/roles';
import { Badge, Empty, Panel } from '../parts';
import './shell.css';

/** The table of roles comes from the server (`access.roles`), so it cannot differ from what the server enforces. */
export function RolesPanel() {
  const access = useContext(AccessContext)?.access ?? null;
  const rows = access ? permissionRows(access.roles) : [];
  const mine = access?.login_required ? access.user?.role : undefined;

  return (
    <Panel title="Roles" note="What each role may do. When sign-in is on, the server checks the role on every request.">
      {!access && <p className="soft">The roles were not loaded.</p>}
      {access && !access.login_required && (
        <p className="soft">Sign-in is off on this server, so every action is allowed. The roles below apply once it is turned on.</p>
      )}
      {access?.login_required && access.user && (
        <p>
          You are signed in as <b>{access.user.name}</b>, {roleName(access.roles, access.user.role)}.
        </p>
      )}
      {access && rows.length === 0 && <Empty title="No roles listed">The server did not send its list of roles.</Empty>}
      {rows.length > 0 && (
        <div className="scroll-x">
          <table>
            <caption className="sh-sr">What each role may do</caption>
            <thead>
              <tr>
                <th scope="col">Role</th>
                {PERMISSIONS.map((permission) => (
                  <th scope="col" key={permission}>
                    {PERMISSION_TEXT[permission].column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.role} className={row.role === mine ? 'picked' : undefined} aria-current={row.role === mine ? 'true' : undefined}>
                  <th scope="row">
                    {row.name}
                    {row.role === mine && (
                      <>
                        {' '}
                        <Badge tone="blue">You</Badge>
                      </>
                    )}
                  </th>
                  {row.cells.map((cell) => (
                    <td key={cell.permission} className={cell.allowed ? 'sh-yes' : 'sh-no'}>
                      {cell.allowed ? 'Yes' : 'No'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="sh-legend">
        {PERMISSIONS.map((permission) => (
          <div key={permission}>
            <dt>{PERMISSION_TEXT[permission].column}</dt>
            <dd>{PERMISSION_TEXT[permission].does[0].toUpperCase() + PERMISSION_TEXT[permission].does.slice(1)}.</dd>
          </div>
        ))}
      </dl>
      <p className="soft">
        Accounts are made with a local command on the server: <code>python -m jevcity.api.access add &lt;name&gt; --role &lt;role&gt;</code>. The
        command asks for the password.
      </p>
    </Panel>
  );
}
