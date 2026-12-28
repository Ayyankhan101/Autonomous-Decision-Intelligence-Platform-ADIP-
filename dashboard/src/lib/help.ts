import { PAGES, type DashboardTab } from './views';

interface PageHelp {
  /** Three to five things to do, in the order that a first-time reader would do them. */
  steps: string[];
  /** What the page cannot tell you. */
  limits: string[];
}

/**
 * Written for the finished pages. A step names only what the page shows: if a page changes, change its
 * lines here. Laya proposes, policy decides, a person can change the result.
 */
const HELP: Record<DashboardTab, PageHelp> = {
  dashboard: {
    steps: [
      'Read the top row. It counts active incidents, high-priority ones, cases that await review and available units, and shows the average simulated travel time.',
      'Select a number to open the matching list. The travel time opens Decision History.',
      'Under Needs attention, select Review to open an incident that awaits review.',
      'Recent activity lists what was recorded for the current incidents. Select Audit log to see every record.',
      'If the page has the button Real feeds, it shows live public data for Peshawar, for information only. Simulated cases brings the incidents back.',
    ],
    limits: ['Units, positions and trips are simulated. They never come from GPS.', 'The numbers describe the current run only.'],
  },
  operations: {
    steps: [
      'Select an incident on the map or in the list. Use the filters to narrow the list.',
      'The box at the top of a case says what is happening and what it waits for.',
      'When a case waits for a person, choose approve, change, reject or ask for another check. A button that your role may not use stays visible and is switched off, with the reason.',
      'Open the sections below it to read the reports, the advice, the policy checks and the units that were compared.',
      'Select Report incident to start a case. In this simulation the report reaches no real emergency service.',
    ],
    limits: [
      'Vehicles and trips are simulated. A unit moves along roads only inside the simulation.',
      'Laya gives advice, which is a proposal. Policy decides whether a case is held, and a person can change the result.',
    ],
  },
  cityops: {
    steps: [
      'Drag to turn the city. Right-drag to move it. Scroll to zoom.',
      'Select an incident or a unit in the scene to see its details.',
      'Click a vehicle that is on its way to lock the camera on it. The map then shows its route and up to two other ways, with slow traffic in orange and heavy traffic in red.',
      'Use the View panel to follow a unit, change what is drawn or go full screen.',
      'To read the whole case, open it in City Operations.',
    ],
    limits: [
      'Units, their movement and the traffic are simulated. They never come from GPS or from real traffic data.',
      'The scene is a simplified drawing of the city. Do not use it to find a route.',
    ],
  },
  flow: {
    steps: [
      'Choose a scenario and select Play. Verified emergency is a fire that policy can approve by itself. Reports disagree has two reports that do not match.',
      'Each step shows what was checked, what Laya advised, what policy decided, and who signed, if a person did.',
      'In Reports disagree the story stops at the decision. Nothing is sent until a person signs.',
      'Select a chapter in the bar at the bottom to look back at an earlier step.',
    ],
    limits: [
      'The vehicle in the story is simulated. It does not come from GPS.',
      'Laya gives advice, which is a proposal. Policy decides, and a person decides where policy holds a case.',
      'In a simulated run, playing a scenario starts a fresh simulation. The Presenter asks first if the run already has other incidents, open or closed.',
    ],
  },
  history: {
    steps: [
      'Decisions lists the stored decisions. Narrow the list with the search box, the dates, type, zone, policy result, human decision, case state and source. “This run only” is on by default.',
      'Select a row, or press Enter on it, to open the full record.',
      'A record shows the report, Laya’s advice, the policy result, the final decision and any person who signed, as separate parts.',
      'On Decisions, export saves every row that matches as CSV or JSON.',
      'Reports shows counts and times as charts. Each chart can be shown as a table.',
    ],
    limits: [
      'Times in Reports are set by the simulation. They say nothing about a real service.',
      'This history is a convenience copy. Only the audit chain in Trust & Audit can show that records were not changed.',
      'Laya’s advice is a proposal. It is shown apart from the decision.',
    ],
  },
  audit: {
    steps: [
      'Overview says what protects a decision. Each line shows its present state and links to the proof.',
      'Decision trace follows one stored decision from the report to the outcome. Each step says who acted.',
      'Policy checks counts the result of each named check over the newest decision of every case in this run.',
      'Fairness counts cases and responses for each zone. A zone with too few cases shows “not enough data”.',
      'Audit chain recalculates every hash when you ask. Test with an edited copy changes a copy in memory and never the stored records.',
    ],
    limits: [
      'A valid chain shows that records were not changed after they were written. It does not show that a decision was right.',
      'Fairness shows counts, not a verdict. Station places and speeds are simulated.',
      'When sign-in is on, running the chain checks needs the verify permission.',
    ],
  },
  settings: {
    steps: [
      'Simulation and AI models start, pause or reset the run, and choose the Laya and image modes. "Simulated answers" are fixed test values. "Real Laya model" asks the model for every new case. AI Capabilities in the header has the same choice.',
      'Simulated travel moves assigned units along roads at the speed that you choose.',
      'Policy position changes how policy ranks units and priority. It never removes the safety holds.',
      'Roles shows what each role may do. When sign-in is on, the server checks the role on every request.',
      'System Diagnostics is for administrators and developers. It shows which services answer, the checks that the backend ran, and a check of the audit log.',
    ],
    limits: [
      'A control that your role may not use stays visible and is switched off, with the reason.',
      'These controls change the simulation only. Nothing here reaches a real emergency service.',
    ],
  },
};

/** Shown under the help of every page. */
export const HELP_GENERAL: string[] = [
  'Vehicles, positions and trips are simulated, not GPS. No report reaches a real emergency service.',
  'Press Ctrl+K, or Cmd+K on a Mac, to search. Press Escape to close a window.',
];

export function helpFor(tab: DashboardTab) {
  return { name: PAGES[tab].name, answers: PAGES[tab].question, ...HELP[tab] };
}
