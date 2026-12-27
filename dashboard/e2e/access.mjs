// Browser check of sign-in, roles, notifications, search and help. To run it,
// start a throwaway API with sign-in turned on, make the accounts, build the dashboard, then run it.
//
//   JEVCITY_ACCOUNTS_PATH=/tmp/e2e-accounts.db python -m jevcity.api.access add <name> --role manager
//   JEVCITY_ACCOUNTS_PATH=/tmp/e2e-accounts.db python -m jevcity.api.access add <name> --role auditor
//   JEVCITY_LOGIN=1 JEVCITY_ACCOUNTS_PATH=/tmp/e2e-accounts.db JEVCITY_AUDIT_PATH=/tmp/e2e-audit.db \
//     uv run uvicorn jevcity.api.app:app --port 8200
//
//   BASE                 API/dashboard origin                      (default http://127.0.0.1:8200)
//   OUT                  where screenshots and results go          (default <os tmp>/jevcity-e2e-access)
//   ACCESS_USER, ACCESS_PASSWORD          an account with the policy and simulate permissions (manager or admin)
//   ACCESS_LOW_USER, ACCESS_LOW_PASSWORD  an account without them (auditor or operator). Without it, the role checks are skipped.
//   ACCESS_LOCKOUT=1     also try wrong passwords until the server refuses. The server then refuses this client
//                        for five minutes, so it runs last, and the accounts cannot be used again until that is over.
//
// The passwords come from the environment only. The script never prints them.
// Not covered: a server with sign-in off and ADIP_API_TOKEN set (it needs another server), where the page
// must say "This server does not accept a sign-in from a browser" and show no form.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8200';
const OUT = process.env.OUT ?? path.join(os.tmpdir(), 'jevcity-e2e-access');
const USER = process.env.ACCESS_USER;
const PASSWORD = process.env.ACCESS_PASSWORD;
const LOW_USER = process.env.ACCESS_LOW_USER;
const LOW_PASSWORD = process.env.ACCESS_LOW_PASSWORD;
if (!USER || !PASSWORD) {
  console.error('Set ACCESS_USER and ACCESS_PASSWORD (see the top of this file).');
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

// --- the backend must be in the mode that this script tests
const me = await fetch(BASE + '/api/auth/me').then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
if (me.status !== 200 || me.body?.login_required !== true || me.body?.user !== null) {
  console.error('The API is not asking for a sign-in. Start it with JEVCITY_LOGIN=1. /api/auth/me answered', me.status);
  process.exit(2);
}
check('without a cookie, /api/auth/me says that sign-in is needed and that nobody is signed in', me.body.login_required === true && me.body.user === null && me.body.permissions.length === 0);
check('without a cookie, the dashboard data is refused', (await fetch(BASE + '/api/dashboard')).status === 401);

const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const watch = (page) => page.on('pageerror', (error) => pageErrors.push(error.message));
const screenshot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

const form = (page) => ({
  name: page.getByLabel('User name'),
  password: page.getByLabel('Password', { exact: true }),
  submit: page.getByRole('button', { name: /^(Sign in|Signing in|Try again in)/ }),
  problem: page.locator('.sh-error'),
});
const signIn = async (page, name, password) => {
  const fields = form(page);
  await fields.name.fill(name);
  await fields.password.fill(password);
  await fields.password.press('Enter');
};
// One try that the backend answers with a refusal. The keyboard focus then moves to the message.
const refusedTry = async (page, name, password) => {
  const answered = page.waitForResponse((r) => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
  await signIn(page, name, password);
  await answered;
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'alert');
};
const inApp = (page) => page.locator('.app-sidebar').waitFor({ timeout: 20000 });
const focusedRole = (page) => page.evaluate(() => document.activeElement?.getAttribute('role') ?? null);
const focusedLabel = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
const hasFocus = (locator) => locator.evaluate((element) => element === document.activeElement);

// =====================================================================================================
// 1. The sign-in page, a wrong password, and the keyboard
// =====================================================================================================
const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
watch(page);
await page.goto(BASE + '/dashboard');
await page.getByRole('heading', { name: 'Sign in' }).waitFor();
let fields = form(page);
check('the sign-in page is shown, and no part of the app is behind it', (await page.locator('.app-sidebar').count()) === 0);
check('the user name field asks for a user name', (await fields.name.getAttribute('autocomplete')) === 'username');
check(
  'the password field is hidden and asks for the current password',
  (await fields.password.getAttribute('type')) === 'password' && (await fields.password.getAttribute('autocomplete')) === 'current-password',
);
check('the first field has the keyboard focus', await hasFocus(fields.name));
await page.getByRole('button', { name: 'Show password' }).click();
check(
  '"Show password" shows it, and the button then says "Hide password"',
  (await fields.password.getAttribute('type')) === 'text' && (await page.getByRole('button', { name: 'Hide password' }).count()) === 1,
);
await page.getByRole('button', { name: 'Hide password' }).click();
await screenshot(page, '01-sign-in');

// A wrong password and an unknown name give the same sentence, and the sentence does not repeat the name.
await refusedTry(page, USER, 'not-the-password-' + Math.random().toString(36).slice(2));
const wrongPassword = await fields.problem.innerText();
check('a wrong password says that the name or password is not right', /name or password is not right/i.test(wrongPassword), wrongPassword);
check('the error has the keyboard focus', (await focusedRole(page)) === 'alert');
check('the password field is empty again', (await fields.password.inputValue()) === '');
await refusedTry(page, 'nobody-' + Math.random().toString(36).slice(2), 'not-the-password');
const unknownName = await fields.problem.innerText();
check('an unknown name gets the same sentence, and the sentence does not name anyone', unknownName === wrongPassword && !unknownName.includes(USER));
await screenshot(page, '02-wrong-password');

// No connection, and a request limit, are told apart from a wrong password.
await page.route('**/api/auth/login', (route) => route.abort());
await signIn(page, USER, 'x');
await page.waitForFunction(() => /cannot be reached/.test(document.querySelector('.sh-error')?.textContent ?? ''));
check('no connection is told as such', true);
await page.unroute('**/api/auth/login');
await page.route('**/api/auth/login', (route) =>
  route.fulfill({ status: 429, headers: { 'Retry-After': '3' }, contentType: 'application/json', body: '{"detail":"too many"}' }),
);
await signIn(page, USER, 'x');
await page.waitForFunction(() => /Too many tries\. Wait 3 s/.test(document.querySelector('.sh-error')?.textContent ?? ''));
check('a request limit says how long to wait, and the button waits too', /^Try again in/.test(await fields.submit.innerText()) && (await fields.submit.isDisabled()));
await page.unroute('**/api/auth/login');
await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor({ timeout: 8000 });
check('the button works again after the wait', await fields.submit.isEnabled());

// The right password, with the keyboard only.
await signIn(page, USER, PASSWORD);
await inApp(page);
check('the right password opens the app', true);
const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
check('the password is not in any storage, and the page cannot read the session cookie', !stored.includes(PASSWORD) && !stored.includes('jevcity_session'));
const cookie = (await context.cookies()).find((item) => item.name === 'jevcity_session');
check(
  'the session cookie is HttpOnly and SameSite=Strict',
  !!cookie && cookie.httpOnly && cookie.sameSite === 'Strict',
  JSON.stringify(cookie && { httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, secure: cookie.secure }),
);
await screenshot(page, '03-signed-in');

// =====================================================================================================
// 2. The account menu, search, help and notifications: keyboard, Escape and the focus on the way back
// =====================================================================================================
const account = page.getByRole('button', { name: /^Account:/ });
await account.waitFor();
await account.click();
// The title of the menu is the full name of the account, not the user name, so it is found by its text.
const menu = page.getByRole('dialog').filter({ hasText: 'Signed in as' });
await menu.waitFor();
check('the account menu says who is signed in and what the role may do', (await menu.innerText()).includes('This role may'));
await page.keyboard.press('Escape');
await menu.waitFor({ state: 'hidden' });
check('Escape closes the account menu and gives the focus back to its button', await hasFocus(account));

await page.getByRole('button', { name: 'Search', exact: true }).click();
const search = page.getByRole('dialog', { name: 'Search' });
await search.waitFor();
const box = search.getByRole('combobox');
check('search opens with the keyboard in its field', await hasFocus(box));
await box.fill('zzzzqqqq');
await search.getByText(/No match for/).waitFor({ timeout: 10000 });
check('a word that matches nothing says "No match"', true);
await box.fill('settings');
await search.getByRole('option', { name: /Settings/ }).first().waitFor();
check('search finds a page, and the group carries its count', (await search.getByText(/^Pages, \d+/).count()) === 1);
await box.press('Enter');
await page.waitForURL(/view=settings/);
await search.waitFor({ state: 'hidden' });
check('Enter opens the active result and closes search', true);
await page.keyboard.press('Control+K');
await search.waitFor();
check('Ctrl+K opens search from the keyboard', await hasFocus(search.getByRole('combobox')));
await page.keyboard.press('Escape');
await search.waitFor({ state: 'hidden' });
check('Escape closes search', true);
const searchButton = page.getByRole('button', { name: 'Search', exact: true });
await searchButton.click();
await search.waitFor();
await page.keyboard.press('Escape');
await search.waitFor({ state: 'hidden' });
check('after Escape the focus is back on the Search button', await hasFocus(searchButton));

const helpButton = page.getByRole('button', { name: 'Help for this page' });
await helpButton.click();
const help = page.getByRole('dialog', { name: /^Help:/ });
await help.waitFor();
const steps = await help.locator('ol li').count();
check('help gives three to five steps for the page', steps >= 3 && steps <= 5, String(steps));
await page.keyboard.press('Escape');
await help.waitFor({ state: 'hidden' });
check('Escape closes help and the focus goes back to its button', await hasFocus(helpButton));

await page.getByRole('button', { name: /^Notifications,/ }).click();
const notes = page.getByRole('dialog', { name: 'Notifications' });
await notes.waitFor();
const unreadInName = Number(/(\d+) unread/.exec(await page.getByRole('button', { name: /^Notifications,/ }).getAttribute('aria-label'))?.[1] ?? 0);
const listed = await notes.locator('li').count();
check(
  'the count on the bell is the number of items marked New, and an empty list says so',
  (await notes.locator('.sh-new').count()) === unreadInName && (listed > 0 || (await notes.getByText('Nothing needs attention').count()) === 1),
  `${unreadInName} unread, ${listed} listed`,
);
await page.keyboard.press('Escape');
await notes.waitFor({ state: 'hidden' });
check('Escape closes notifications and the focus goes back to the bell', (await focusedLabel(page)).startsWith('Notifications'));

// =====================================================================================================
// 3. Settings: system diagnostics, roles; and the end of a session
// =====================================================================================================
const meNow = await page.request.get(BASE + '/api/auth/me').then((r) => r.json());
check('the account in the menu is the one that the backend reports', meNow.user?.username === USER);
await page.goto(BASE + '/dashboard?view=settings');
await page.getByRole('heading', { name: 'System Diagnostics' }).waitFor();
await page.getByText(/Status: (OK|degraded)/).waitFor({ timeout: 15000 }).catch(() => {});
check('System Diagnostics shows the status that the backend reports', (await page.getByText(/Status: (OK|degraded)/).count()) === 1, (await page.locator('.load-problem').allInnerTexts()).join(' | '));
const rolesTable = page.getByRole('table', { name: 'What each role may do' });
await rolesTable.waitFor();
check('the table of roles has a row for each role that the server lists', (await rolesTable.locator('tbody tr').count()) === meNow.roles.length, `${meNow.roles.length} roles`);
check('the table marks the role of the signed-in person', (await rolesTable.locator('tr[aria-current="true"]').count()) === 1);
check('the page says how accounts are made', (await page.getByText('python -m jevcity.api.access add').count()) === 1);
if (meNow.permissions.includes('policy') && meNow.permissions.includes('simulate')) {
  check('a role with the policy and simulate permissions has no control switched off', (await page.locator('fieldset.sh-guard:disabled').count()) === 0);
}
await screenshot(page, '04-settings');

// The session ends: the next request is refused, and the app goes back to the sign-in page.
await context.clearCookies();
await page.getByRole('heading', { name: 'Sign in' }).waitFor({ timeout: 20000 });
check('when the session ends the sign-in page comes back, with the reason', (await page.getByText('Your session has ended.').count()) === 1);
check('nothing of the app stays on screen', (await page.locator('.app-sidebar').count()) === 0);

// A backend that cannot say who is signed in keeps the app closed.
await page.route('**/api/auth/me', (route) => route.abort());
await page.reload();
await page.getByRole('heading', { name: 'JevCity cannot check who is signed in' }).waitFor();
check('when the backend cannot say who is signed in, the app stays closed', (await page.locator('.app-sidebar').count()) === 0);
await page.unroute('**/api/auth/me');
await page.getByRole('button', { name: 'Try again' }).click();
await page.getByRole('heading', { name: 'Sign in' }).waitFor();
check('"Try again" asks the backend again', true);

// The free server of the public demo sleeps when nobody visits. The gateway answers for it until it has started.
let asked = 0;
await page.route('**/api/auth/me', (route) => {
  asked += 1;
  return asked < 3 ? route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' }) : route.continue();
});
await page.reload();
await page.getByText('Starting the server.').waitFor();
check('a server that is still starting is told as such, and the app stays closed', (await page.locator('.app-sidebar').count()) === 0);
await screenshot(page, '04b-starting');
await page.getByRole('heading', { name: 'Sign in' }).waitFor();
check('the page goes on by itself when the server has started', asked === 3, `${asked} questions`);
await page.unroute('**/api/auth/me');

// =====================================================================================================
// 4. A role that may not change things
// =====================================================================================================
if (LOW_USER && LOW_PASSWORD) {
  await signIn(page, LOW_USER, LOW_PASSWORD);
  await inApp(page);
  await page.goto(BASE + '/dashboard?view=settings');
  await page.getByRole('heading', { name: 'Policy position' }).waitFor();
  const low = await page.request.get(BASE + '/api/auth/me').then((r) => r.json());
  const mayPolicy = low.permissions.includes('policy');
  if (mayPolicy) {
    console.error('ACCESS_LOW_USER has the policy permission, so the role checks would prove nothing. Use an auditor or an operator.');
    process.exit(2);
  }
  check('a role without the policy permission sees the policy controls, switched off', (await page.locator('fieldset.sh-guard:disabled').count()) >= 1);
  check('the reason is next to them', (await page.getByText(/Your role cannot change the policy position\./).count()) === 1);
  // The write is sent from the page, so that the browser adds the cookie and `Sec-Fetch-Site: same-origin`.
  // Without that header the server would answer 403 to any role, and this check would prove nothing.
  const denied = await page.evaluate(async () => {
    const answer = await fetch('/api/policy/position', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ position: 'ECO', reoptimise_active: false }),
    });
    return { status: answer.status, text: await answer.text() };
  });
  check(
    'the server refuses the same change as well, and names the permission',
    denied.status === 403 && denied.text.includes('policy'),
    `${denied.status} ${denied.text.slice(0, 80)}`,
  );
  const maySimulate = low.permissions.includes('simulate');
  await page.goto(BASE + '/dashboard');
  await inApp(page);
  const runToggle = page.locator('.run-toggle');
  // It only exists once the first snapshot is there, and not at all with live feeds.
  await runToggle.waitFor({ timeout: 10000 }).catch(() => {});
  if (await runToggle.count()) {
    check('the Run/Pause button is switched off for a role without the simulate permission', maySimulate || (await runToggle.isDisabled()));
  }
  await screenshot(page, '05-low-role');

  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  check('Sign out returns to the sign-in page and says so', (await page.getByText('You are signed out.').count()) === 1);
  check('after Sign out the dashboard data is refused', (await page.request.get(BASE + '/api/dashboard')).status() === 401);
} else {
  console.log('SKIP  role checks: set ACCESS_LOW_USER and ACCESS_LOW_PASSWORD');
}

// =====================================================================================================
// 4b. Two tabs: the cookie is shared, so a tab that was waiting must show the person who is signed in now
// =====================================================================================================
if (LOW_USER && LOW_PASSWORD) {
  const second = await context.newPage();
  watch(second);
  await signIn(page, USER, PASSWORD);
  await inApp(page);
  await second.goto(BASE + '/dashboard?view=settings');
  await second.getByRole('button', { name: /^Account:/ }).waitFor();
  check('the second tab shows the first person', ((await second.getByRole('button', { name: /^Account:/ }).getAttribute('aria-label')) ?? '').includes(meNow.user.name));
  // The first person signs out in tab 1 and the other signs in there. Tab 2 was hidden and polled nothing.
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  await signIn(page, LOW_USER, LOW_PASSWORD);
  await inApp(page);
  const lowName = (await page.request.get(BASE + '/api/auth/me').then((r) => r.json())).user.name;
  // Tab 2 comes back to the front.
  await second.evaluate(() => window.dispatchEvent(new Event('focus')));
  await second.waitForURL(/\/dashboard$/, { timeout: 15000 });
  await second.getByRole('button', { name: /^Account:/ }).waitFor();
  check('the second tab now shows the person who is signed in, on a clean page', ((await second.getByRole('button', { name: /^Account:/ }).getAttribute('aria-label')) ?? '').includes(lowName));
  await second.close();
  await page.getByRole('button', { name: /^Account:/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
}

// =====================================================================================================
// 5. A phone: touch targets of 44 px, and no sideways scroll
// =====================================================================================================
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const small = await phone.newPage();
watch(small);
await small.goto(BASE + '/dashboard');
await small.getByRole('heading', { name: 'Sign in' }).waitFor();
fields = form(small);
const sizes = await Promise.all([fields.name, fields.password, fields.submit, small.getByRole('button', { name: 'Show password' })].map((item) => item.boundingBox()));
check(
  'every control of the sign-in page is at least 44 px high on a touch screen',
  sizes.every((size) => size && size.height >= 43.5),
  sizes.map((size) => Math.round(size?.height ?? 0)).join(' '),
);
check('the sign-in page does not scroll sideways at 390 px', await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
await screenshot(small, '06-phone');
await phone.close();

// =====================================================================================================
// 6. The limit on wrong passwords. It locks this client for five minutes, so it is the last check.
// =====================================================================================================
if (process.env.ACCESS_LOCKOUT === '1') {
  const locked = await context.newPage();
  watch(locked);
  await locked.goto(BASE + '/dashboard');
  await locked.getByRole('heading', { name: 'Sign in' }).waitFor();
  fields = form(locked);
  for (let attempt = 0; attempt < 8 && !(await fields.submit.isDisabled()); attempt++) {
    await refusedTry(locked, USER, 'wrong-' + attempt).catch(() => {});
  }
  await locked.waitForFunction(() => /Too many tries/.test(document.querySelector('.sh-error')?.textContent ?? ''), null, { timeout: 15000 });
  check('after too many wrong passwords the page says how long to wait', /Wait \d+ min/.test(await fields.problem.innerText()), await fields.problem.innerText());
  check('the button is switched off while the server refuses', await fields.submit.isDisabled());
  await screenshot(locked, '07-lockout');
}

check('no uncaught error in the page', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(OUT, 'access.json'), JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed   (artifacts: ${OUT})`);
process.exit(failed.length ? 1 : 0);
