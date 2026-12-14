/**
 * Bundled sample scenario for testing and first-run exploration.
 *
 * Uses the v2 unified node model throughout: every node is type 'node',
 * entry comes from startNodeId, endings come from 0 outputs + outcome data.
 * Loading it repeatedly overwrites the same scenario (fixed IDs) rather
 * than piling up copies.
 */

import { v4 as uuidv4 } from 'uuid';
import type { Scenario } from '@/types/scenario';
import type { LogicNode } from '@/lib/logic/types';

export const SAMPLE_SCENARIO_ID = 'sample-phishing-demo';
export const LOGIC_SAMPLE_SCENARIO_ID = 'sample-phishing-logic';
export const DEMO_SCENARIO_ID = 'demo-vendor-email';

export function createSampleScenario(): Scenario {
  const now = new Date().toISOString();

  return {
    id: SAMPLE_SCENARIO_ID,
    version: '2.0',
    startNodeId: 'n-start',
    meta: {
      title: 'Spot the Phish',
      description:
        'A short phishing-awareness demo scenario. Safe to edit or delete: reload it anytime from the home page.',
      author: 'Cynario',
      created: now,
      modified: now,
      tags: ['sample', 'phishing', 'demo'],
    },
    nodes: [
      {
        id: 'n-start',
        type: 'node',
        position: { x: 250, y: 40 },
        data: {
          title: 'Monday Morning',
          content:
            "You arrive at work and check your email. There's a message from **IT Support** asking you to verify your credentials due to a 'security update.'\n\nThe email looks official but something feels off...",
          outputs: [
            { id: 'o-click', type: 'button', label: 'Click the link', order: 0 },
            { id: 'o-check', type: 'button', label: 'Check the sender', order: 1 },
          ],
        },
      },
      {
        id: 'n-link',
        type: 'node',
        position: { x: 60, y: 260 },
        data: {
          title: 'The Link',
          content:
            "You click the link. It opens a login page that looks like your company's portal.\n\nThe URL bar shows: `secure-update-portal.com/login`",
          outputs: [
            { id: 'o-creds', type: 'button', label: 'Enter your credentials', order: 0 },
            { id: 'o-wait', type: 'button', label: 'Wait: check the URL first', order: 1 },
          ],
        },
      },
      {
        id: 'n-sender',
        type: 'node',
        position: { x: 440, y: 260 },
        data: {
          title: 'Checking the Sender',
          content:
            "You hover over the sender's email address.\n\nIt shows: `it-support@company-security.net`\n\nYour company's actual domain is `@yourcompany.com`",
          outputs: [{ id: 'o-report', type: 'button', label: 'Report as phishing', order: 0 }],
        },
      },
      {
        id: 'n-compromised',
        type: 'node',
        position: { x: 60, y: 500 },
        data: {
          title: 'Compromised!',
          content:
            'You entered your credentials on a fake site. The attacker now has access to your account.\n\n**Lesson:** Always verify URLs before entering credentials.',
          outputs: [],
          outcome: { type: 'failure', score: 10 },
        },
      },
      {
        id: 'n-reported',
        type: 'node',
        position: { x: 440, y: 500 },
        data: {
          title: 'Great Catch!',
          content:
            'You reported the phishing attempt. The security team blocked the domain and warned others.\n\n**You earned:** Human Firewall Badge 🛡️',
          outputs: [],
          outcome: { type: 'success', score: 95 },
        },
      },
    ],
    edges: [
      { id: 'e-start-link', source: 'n-start', target: 'n-link', sourceHandle: 'o-click' },
      { id: 'e-start-sender', source: 'n-start', target: 'n-sender', sourceHandle: 'o-check' },
      { id: 'e-link-creds', source: 'n-link', target: 'n-compromised', sourceHandle: 'o-creds' },
      { id: 'e-link-sender', source: 'n-link', target: 'n-sender', sourceHandle: 'o-wait' },
      { id: 'e-sender-report', source: 'n-sender', target: 'n-reported', sourceHandle: 'o-report' },
    ],
    settings: {
      allowReplay: true,
      showProgress: true,
      mode: 'basic',
    },
  };
}

/**
 * Logic-aware sample (trial / feat/content-logic). Exercises the full runtime
 * model end-to-end in the real player: scenario VARIABLES, per-node onEnter and
 * per-edge onChoice ACTIONS that mutate state, a visibility-GATED choice, TEMPLATED
 * content that reads state back (`{% $score %}` / `{% $grade %}` / `{% if %}`), a
 * COMPUTED grade, and ranked OUTCOME RULES that pick the ending from state.
 *
 * No opinionated state HUD — state shows up only where the author put it
 * (templated into content + the outcome screen). See dd-2026-06-19.
 */
export function createLogicSampleScenario(): Scenario {
  const now = new Date().toISOString();

  return {
    id: LOGIC_SAMPLE_SCENARIO_ID,
    version: '2.0',
    startNodeId: 'n-start',
    meta: {
      title: 'Phishing Triage: The Monday Inbox',
      description:
        'A scored phishing-triage scenario. Demonstrates variables, actions, gated choices, templated content, and state-driven endings. Safe to edit, play, or delete.',
      author: 'Cynario',
      created: now,
      modified: now,
      tags: ['sample', 'phishing', 'logic', 'gamification'],
    },
    // --- declared scenario state ---
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'reported', label: 'Reported', type: 'boolean', initial: false },
      { id: 'enteredCreds', label: 'Entered credentials', type: 'boolean', initial: false },
      { id: 'checkedSender', label: 'Checked sender', type: 'boolean', initial: false },
    ],
    // --- read-only computed value ---
    computed: [
      {
        id: 'grade',
        label: 'Grade',
        type: 'string',
        expr: {
          if: [
            { '>=': [{ var: 'score' }, 80] },
            'A',
            { '>=': [{ var: 'score' }, 50] },
            'B',
            { '>=': [{ var: 'score' }, 20] },
            'C',
            'D',
          ],
        },
      },
    ],
    // --- ranked, first-match endings driven by state ---
    outcomeRules: [
      {
        id: 'r-compromised',
        when: { var: 'enteredCreds' },
        ending: 'Compromised',
        scoreBand: 'Critical',
        feedback:
          'You entered credentials on a spoofed page. Always verify the URL and sender before signing in.',
      },
      {
        id: 'r-firewall',
        when: { and: [{ var: 'reported' }, { not: [{ var: 'enteredCreds' }] }] },
        ending: 'Human Firewall',
        scoreBand: 'Excellent',
        feedback:
          'Textbook response: you verified the sender and reported the phish so the team could block it.',
      },
      {
        id: 'r-cautious',
        when: { var: 'checkedSender' },
        ending: 'Cautious',
        scoreBand: 'Good',
        feedback:
          'You spotted the spoofed sender but stopped short of reporting. Reporting protects everyone else too.',
      },
      {
        id: 'r-fallback',
        ending: 'Inconclusive',
        feedback: 'The case was closed without a clear resolution.',
      },
    ],
    nodes: [
      {
        id: 'n-start',
        type: 'node',
        position: { x: 250, y: 40 },
        data: {
          title: 'Monday Morning',
          content:
            "An email from **IT Support** asks you to verify your credentials for a 'security update.' It looks official, but something feels off.",
          outputs: [
            { id: 'o-click', type: 'button', label: 'Click the link', order: 0 },
            { id: 'o-check', type: 'button', label: 'Check the sender first', order: 1 },
          ],
        },
      },
      {
        id: 'n-link',
        type: 'node',
        position: { x: 60, y: 260 },
        data: {
          title: 'The Link',
          content:
            'The link opens a login page that mimics your company portal. The URL bar reads `secure-update-portal.com/login`.',
          outputs: [
            { id: 'o-creds', type: 'button', label: 'Enter your credentials', order: 0 },
            { id: 'o-wait', type: 'button', label: 'Stop: check the sender instead', order: 1 },
          ],
        },
      },
      {
        id: 'n-sender',
        type: 'node',
        position: { x: 440, y: 260 },
        // entering here = you inspected the sender: bank the points, set the flag
        data: {
          title: 'Checking the Sender',
          content:
            'The sender is `it-support@company-security.net`, not your real `@yourcompany.com` domain. This is a spoof.\n\n*(+20 for verifying. Score: {% $score %})*',
          logic: {
            onEnter: [
              { type: 'setFlag', var: 'checkedSender' },
              { type: 'inc', var: 'score', value: 20 },
            ],
          },
          outputs: [
            { id: 'o-report', type: 'button', label: 'Report it as phishing', order: 0 },
            { id: 'o-ignore', type: 'button', label: 'Just delete it', order: 1 },
          ],
        },
      },
      {
        id: 'n-compromised',
        type: 'node',
        position: { x: 60, y: 500 },
        data: {
          title: 'Compromised',
          content:
            'You entered your credentials on a fake site. The attacker now has your account.\n\nFinal score: **{% $score %}**. Grade: **{% $grade %}**.',
          outputs: [],
          outcome: { type: 'failure' },
        },
      },
      {
        id: 'n-debrief',
        type: 'node',
        position: { x: 440, y: 500 },
        data: {
          title: 'Debrief',
          content:
            'Score so far: **{% $score %}** (grade **{% $grade %}**).\n\n{% if reported %}You reported the phish. Nicely done.{% else %}You never reported it. Reporting is what protects your coworkers.{% endif %}',
          outputs: [
            // gated: only meaningful if you actually reported it
            {
              id: 'o-file',
              type: 'button',
              label: 'File the formal incident report (+5)',
              order: 0,
            },
            { id: 'o-done', type: 'button', label: 'Close the case', order: 1 },
          ],
        },
      },
      {
        id: 'n-closed',
        type: 'node',
        position: { x: 440, y: 740 },
        data: {
          title: 'Case Closed',
          content: 'Case closed. Final score: **{% $score %}**. Grade: **{% $grade %}**.',
          outputs: [],
          outcome: { type: 'neutral' },
        },
      },
    ],
    edges: [
      { id: 'e-start-link', source: 'n-start', target: 'n-link', sourceHandle: 'o-click' },
      { id: 'e-start-sender', source: 'n-start', target: 'n-sender', sourceHandle: 'o-check' },
      {
        id: 'e-link-creds',
        source: 'n-link',
        target: 'n-compromised',
        sourceHandle: 'o-creds',
        data: {
          logic: {
            onChoice: [
              { type: 'setFlag', var: 'enteredCreds' },
              { type: 'dec', var: 'score', value: 30 },
            ],
          },
        },
      },
      {
        id: 'e-link-wait',
        source: 'n-link',
        target: 'n-sender',
        sourceHandle: 'o-wait',
        data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 10 }] } },
      },
      {
        id: 'e-sender-report',
        source: 'n-sender',
        target: 'n-debrief',
        sourceHandle: 'o-report',
        data: {
          logic: {
            onChoice: [
              { type: 'setFlag', var: 'reported' },
              { type: 'inc', var: 'score', value: 40 },
            ],
          },
        },
      },
      { id: 'e-sender-ignore', source: 'n-sender', target: 'n-debrief', sourceHandle: 'o-ignore' },
      {
        id: 'e-debrief-file',
        source: 'n-debrief',
        target: 'n-closed',
        sourceHandle: 'o-file',
        data: {
          logic: {
            // disabled with a reason until you've reported it
            visibility: {
              condition: { var: 'reported' },
              gate: 'disable',
              reason: 'nothing to file. You never reported it',
            },
            onChoice: [{ type: 'inc', var: 'score', value: 5 }],
          },
        },
      },
      { id: 'e-debrief-done', source: 'n-debrief', target: 'n-closed', sourceHandle: 'o-done' },
    ],
    settings: {
      allowReplay: true,
      showProgress: true,
      mode: 'advanced',
    },
  };
}

/**
 * "The Vendor Email" — the showcase DEMO scenario (record-and-play, not a test
 * rig). A polished ~8-scene invoice-fraud / social-engineering drill written to
 * look and read well on screen: strong scene titles, crisp prose, real choice
 * labels, and a clean left-to-right branch tree with explicit, non-overlapping
 * node positions.
 *
 * It exercises the tool's range VISIBLY in one playthrough:
 *   - branching decisions (the 3-way "Trust, but Verify")
 *   - an enum INPUT capture on the opening scene ("what do you check first?")
 *   - a QUIZ-marked scene (correct/wrong outputs feeding `score`)
 *   - variables + a COMPUTED grade + ranked OUTCOME RULES → a verdict banner
 *   - a GUARDED path (block the domain company-wide) that unlocks only once
 *     you've verified the email is malicious — placed INLINE in the prose
 *   - conditional templated content that reads state back
 *
 * (No video scene: Video Mode needs a real media URL, and shipping a dead link
 * would read badly on camera — omitted deliberately rather than faked.)
 *
 * Fixed ids (like the two samples above): reloading overwrites the same demo
 * rather than piling up copies, so the owner can reload between takes.
 */
export function createVendorEmailScenario(): Scenario {
  const now = new Date().toISOString();

  return {
    id: DEMO_SCENARIO_ID,
    version: '2.0',
    startNodeId: 'n-email',
    meta: {
      title: 'The Vendor Email',
      description:
        'A vendor asks you to change their bank details for a $48,000 invoice. They want it paid today. Verify the request or risk wiring the money to an attacker. A branching invoice-fraud drill with scoring, a guarded containment path, and a scored verdict.',
      author: 'Cynario',
      created: now,
      modified: now,
      tags: ['demo', 'security', 'social-engineering', 'invoice-fraud'],
    },
    // --- declared scenario state ---
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      {
        id: 'verified',
        label: 'Verified through a trusted channel',
        type: 'boolean',
        initial: false,
      },
      { id: 'reported', label: 'Reported to security', type: 'boolean', initial: false },
      { id: 'wired', label: 'Payment sent', type: 'boolean', initial: false },
      {
        id: 'firstMove',
        label: 'First thing checked',
        type: 'enum',
        enumValues: [
          'the sender’s address',
          'the invoice attachment',
          'the account number',
          'nothing',
        ],
        initial: 'the sender’s address',
      },
    ],
    // --- read-only computed grade off the running score ---
    computed: [
      {
        id: 'grade',
        label: 'Grade',
        type: 'string',
        expr: {
          if: [
            { '>=': [{ var: 'score' }, 70] },
            'A',
            { '>=': [{ var: 'score' }, 45] },
            'B',
            { '>=': [{ var: 'score' }, 20] },
            'C',
            'D',
          ],
        },
      },
    ],
    // --- ranked, first-match verdict driven by state ---
    outcomeRules: [
      {
        id: 'r-funds-gone',
        when: { and: [{ var: 'wired' }, { not: [{ var: 'reported' }] }] },
        ending: 'Funds Gone',
        scoreBand: 'Critical',
        feedback:
          'The transfer went out before anyone verified the request. Wire fraud like this is rarely recovered: verification has to come first, every time.',
      },
      {
        id: 'r-contained-slip',
        when: { var: 'wired' },
        ending: 'Contained After a Slip',
        scoreBand: 'At Risk',
        feedback:
          'The money moved, but you escalated fast. Speed of reporting is what gives the bank any chance to claw a transfer back.',
      },
      {
        id: 'r-textbook',
        when: { and: [{ var: 'verified' }, { var: 'reported' }] },
        ending: 'Textbook Response',
        scoreBand: 'Excellent',
        feedback:
          'You verified through a trusted channel and reported it so the whole company was protected. This is exactly how the drill should go.',
      },
      {
        id: 'r-caught',
        when: { var: 'verified' },
        ending: 'Threat Caught',
        scoreBand: 'Solid',
        feedback:
          'You spotted the fraud and stopped the payment. Reporting it as well would have protected your coworkers too.',
      },
      {
        id: 'r-unresolved',
        ending: 'Unresolved',
        feedback:
          'The email was never verified or reported: a lucky miss rather than a safe process.',
      },
    ],
    nodes: [
      // ── S1, opening + enum input capture ──────────────────────────────
      {
        id: 'n-email',
        type: 'start',
        position: { x: 40, y: 320 },
        data: {
          title: 'A Tuesday Morning Email',
          content:
            'An email lands from **Northwind Freight**, a supplier you pay every month. Their bank has changed, it says: please send this week’s **$48,000** invoice to a new account today to avoid a late fee.\n\nThe logo is right and the tone is friendly. But no one has ever asked you to change payment details by email before.',
          contentType: 'markdown',
          logic: { onExit: [{ type: 'capture', var: 'firstMove', from: 'eventValue' }] },
          outputs: [
            {
              id: 'o-first',
              type: 'enum',
              label: 'Before you touch the payment: what do you check first?',
              order: 0,
              input: {
                var: 'firstMove',
                options: [
                  'the sender’s address',
                  'the invoice attachment',
                  'the account number',
                  'nothing',
                ],
                required: true,
              },
            },
          ],
        },
      },

      // ── S2, quiz-marked scene ─────────────────────────────────────────
      {
        id: 'n-tell',
        type: 'node',
        position: { x: 360, y: 320 },
        data: {
          title: 'Spot the Tell',
          sceneMode: 'quiz',
          content:
            'You read it again, slowly. Several details feel slightly off, but one is the giveaway that separates a real request from a scam.\n\n**Which is the biggest red flag?**',
          contentType: 'markdown',
          outputs: [
            {
              id: 'o-tell-correct',
              type: 'button',
              label: 'A new bank account, requested by email',
              order: 0,
              metadata: { mark: 'correct' },
            },
            {
              id: 'o-tell-wrong',
              type: 'button',
              label: 'The invoice is attached as a PDF',
              order: 1,
              metadata: { mark: 'wrong' },
            },
          ],
        },
      },

      // ── S3, the core 3-way decision ───────────────────────────────────
      {
        id: 'n-verify',
        type: 'decision',
        position: { x: 680, y: 320 },
        data: {
          title: 'Trust, but Verify',
          content:
            'A changed account plus an urgent deadline is the classic setup for invoice fraud. Score so far: **{% $score %}**. How do you respond?',
          contentType: 'markdown',
          outputs: [
            {
              id: 'o-call',
              type: 'button',
              label: 'Call Northwind on a number you already have',
              order: 0,
            },
            {
              id: 'o-reply',
              type: 'button',
              label: 'Reply to the email and ask them to confirm',
              order: 1,
            },
            {
              id: 'o-update',
              type: 'button',
              label: 'Update the account now. It’s a vendor you know',
              order: 2,
            },
          ],
        },
      },

      // ── S4, the good branch (verified) ────────────────────────────────
      {
        id: 'n-callback',
        type: 'node',
        position: { x: 1020, y: 60 },
        data: {
          title: 'The Callback',
          content:
            'You dial the number from last quarter’s contract, not the one in the email. Northwind’s accounts team is baffled: they never sent it, and their bank hasn’t changed. The request was a forgery.',
          contentType: 'markdown',
          outputs: [
            { id: 'o-report', type: 'button', label: 'Report it to the security team', order: 0 },
            { id: 'o-delete', type: 'button', label: 'Delete it and get back to work', order: 1 },
          ],
        },
      },

      // ── S5, the middle branch (reply) ─────────────────────────────────
      {
        id: 'n-reply',
        type: 'node',
        position: { x: 1020, y: 320 },
        data: {
          title: 'The Reply',
          content:
            'You reply asking them to confirm. Minutes later a warm, professional message insists it’s genuine and leans harder on the deadline. Real urgency, or pressure to skip a step?',
          contentType: 'markdown',
          outputs: [
            {
              id: 'o-late-verify',
              type: 'button',
              label: 'Stop and call a number you already trust',
              order: 0,
            },
            {
              id: 'o-send',
              type: 'button',
              label: 'Send the payment: they sound legitimate',
              order: 1,
            },
          ],
        },
      },

      // ── S6, the bad branch (money sent) ───────────────────────────────
      {
        id: 'n-wire',
        type: 'node',
        position: { x: 1020, y: 580 },
        data: {
          title: 'The Wire',
          content:
            'The **$48,000** leaves for the new account. An hour later the real Northwind calls about the *original* invoice: still unpaid. The money went straight to the attacker.',
          contentType: 'markdown',
          outputs: [
            {
              id: 'o-bank',
              type: 'button',
              label: 'Call the bank immediately to recall it',
              order: 0,
            },
          ],
        },
      },

      // ── S7, containment with an inline, guarded path ──────────────────
      {
        id: 'n-contain',
        type: 'decision',
        position: { x: 1360, y: 320 },
        data: {
          title: 'Contain It',
          content:
            'Now you lock things down. You can [block the sender’s domain company-wide](choice:o-block) so no one else gets hit, or [keep the block to your own mailbox](choice:o-scope) for now.\n\n{% if verified %}You’ve confirmed the email is malicious, so the company-wide block is on the table.{% else %}You haven’t confirmed it’s malicious yet: a company-wide block will have to wait.{% endif %}',
          contentType: 'markdown',
          outputs: [
            {
              id: 'o-block',
              type: 'button',
              label: 'Block the sender’s domain company-wide',
              order: 0,
            },
            { id: 'o-scope', type: 'button', label: 'Scope the block to my mailbox', order: 1 },
          ],
        },
      },

      // ── S8, the debrief (terminal outcome) ────────────────────────────
      {
        id: 'n-debrief',
        type: 'outcome',
        position: { x: 1700, y: 320 },
        data: {
          title: 'The Debrief',
          content:
            'Case closed. Your first instinct was to check **{% $firstMove %}**.\n\nFinal score: **{% $score %}**. Grade: **{% $grade %}**.\n\n{% if wired %}The payment left the building, so the debrief turns to recovery and prevention.{% else %}No money moved. You treated an urgent email as a claim to verify, not an order to obey.{% endif %}',
          contentType: 'markdown',
          outputs: [],
          outcome: { type: 'neutral' },
        },
      },
    ],
    edges: [
      // S1 → S2 (input submits, eventless route forward)
      { id: 'e-email-tell', source: 'n-email', target: 'n-tell' },

      // S2 quiz → S3 (correct answer banks points)
      {
        id: 'e-tell-correct',
        source: 'n-tell',
        target: 'n-verify',
        sourceHandle: 'o-tell-correct',
        data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 15 }] } },
      },
      { id: 'e-tell-wrong', source: 'n-tell', target: 'n-verify', sourceHandle: 'o-tell-wrong' },

      // S3 3-way branch
      {
        id: 'e-verify-call',
        source: 'n-verify',
        target: 'n-callback',
        sourceHandle: 'o-call',
        data: {
          logic: {
            onChoice: [
              { type: 'setFlag', var: 'verified' },
              { type: 'inc', var: 'score', value: 30 },
            ],
          },
        },
      },
      {
        id: 'e-verify-reply',
        source: 'n-verify',
        target: 'n-reply',
        sourceHandle: 'o-reply',
        data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 5 }] } },
      },
      {
        id: 'e-verify-update',
        source: 'n-verify',
        target: 'n-wire',
        sourceHandle: 'o-update',
        data: {
          logic: {
            onChoice: [
              { type: 'setFlag', var: 'wired' },
              { type: 'dec', var: 'score', value: 25 },
            ],
          },
        },
      },

      // S4 callback → contain
      {
        id: 'e-callback-report',
        source: 'n-callback',
        target: 'n-contain',
        sourceHandle: 'o-report',
        data: {
          logic: {
            onChoice: [
              { type: 'setFlag', var: 'reported' },
              { type: 'inc', var: 'score', value: 25 },
            ],
          },
        },
      },
      {
        id: 'e-callback-delete',
        source: 'n-callback',
        target: 'n-contain',
        sourceHandle: 'o-delete',
      },

      // S5 reply → verify late (good) or wire (bad)
      {
        id: 'e-reply-verify',
        source: 'n-reply',
        target: 'n-contain',
        sourceHandle: 'o-late-verify',
        data: {
          logic: {
            onChoice: [
              { type: 'setFlag', var: 'verified' },
              { type: 'inc', var: 'score', value: 10 },
            ],
          },
        },
      },
      {
        id: 'e-reply-send',
        source: 'n-reply',
        target: 'n-wire',
        sourceHandle: 'o-send',
        data: {
          logic: {
            onChoice: [
              { type: 'setFlag', var: 'wired' },
              { type: 'dec', var: 'score', value: 25 },
            ],
          },
        },
      },

      // S6 wire → contain
      {
        id: 'e-wire-bank',
        source: 'n-wire',
        target: 'n-contain',
        sourceHandle: 'o-bank',
        data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 5 }] } },
      },

      // S7 contain → debrief; the company-wide block is GUARDED on `verified`
      {
        id: 'e-contain-block',
        source: 'n-contain',
        target: 'n-debrief',
        sourceHandle: 'o-block',
        data: {
          logic: {
            visibility: {
              condition: { var: 'verified' },
              gate: 'disable',
              reason: 'confirm the email is malicious before blocking an entire domain',
            },
            onChoice: [{ type: 'inc', var: 'score', value: 15 }],
          },
        },
      },
      { id: 'e-contain-scope', source: 'n-contain', target: 'n-debrief', sourceHandle: 'o-scope' },
    ],
    settings: {
      allowReplay: true,
      showProgress: true,
      mode: 'advanced',
    },
  };
}

/**
 * Builder Test Harness — a HUB + LINEAR scenario that exercises every builder
 * surface from ONE load. A start INDEX Scene jumps straight to the first Scene
 * of each section; every Scene also carries a forward path so the whole thing
 * walks end-to-end to a Done outcome that links back to the index.
 *
 * Four sections:
 *   A. MODES         — one Scene per authoring Mode (Decision / Slides / Quiz /
 *                      Video / Custom), each with `sceneMode` set explicitly.
 *   B. LOGIC & FX    — Scene rules (WHEN/IF/DO onEnter+onExit with guards) and a
 *                      computed variable driving both conditional content and a
 *                      guarded path.
 *   C. INPUTS & VARS — an ask-for-input Scene (enum capture) and a Scene that
 *                      binds every variable type.
 *   D. MARKUP        — the old markup bake-off content, folded + enriched, plus
 *                      the inert security smoke Scene.
 *
 * Unlike the demo samples above (fixed ids → reloading overwrites the same
 * scenario), this stamps FRESH ids on every call, so each "Load test harness"
 * drops a brand-new copy you can edit/play/delete without clobbering the last.
 * The remap keeps output ids (and therefore edge `sourceHandle`s) node-local and
 * unchanged, so the Output⋈Edge wiring survives id regeneration and the strict
 * import gate still accepts it.
 */
export function createMarkupBakeoffScenario(): Scenario {
  const now = new Date().toISOString();

  // breachConfirmed = (score >= 80) AND passed. A boolean computed value —
  // read by section B's conditional content and its guarded path.
  const breachConfirmedExpr: LogicNode = {
    and: [{ '>=': [{ var: 'score' }, 80] }, { var: 'passed' }],
  };

  // Authoring shape with stable, readable ids — remapped to fresh ids on the way out.
  const base: Scenario = {
    id: 'builder-test-harness',
    version: '2.0',
    startNodeId: 'n-index',
    meta: {
      title: '🧪 Builder Test Harness',
      description:
        'A hub + linear harness that exercises every builder surface: all six Scene Modes, Decision presentation, scene rules, computed values, guarded paths, input capture, every variable type, and the markup/security bake-off. Jump from the index or walk it end-to-end.',
      author: 'Cynario',
      created: now,
      modified: now,
      tags: ['test', 'harness', 'markup', 'logic', 'inputs'],
    },
    // --- read-only computed value: joins the same namespace as variables ---
    computed: [
      {
        id: 'breachConfirmed',
        label: 'Breach confirmed',
        type: 'boolean',
        expr: breachConfirmedExpr,
      },
    ],
    // --- ranked, first-match endings driven by state (exercises the outcome-rules surface) ---
    outcomeRules: [
      {
        id: 'r-breach',
        when: { var: 'breachConfirmed' },
        ending: 'Breach Confirmed',
        scoreBand: 'Critical',
        feedback: 'Score cleared 80 and you passed: the breach path is confirmed.',
      },
      {
        id: 'r-pass',
        when: { '>=': [{ var: 'score' }, 50] },
        ending: 'Passed',
        scoreBand: 'Good',
        feedback: 'You cleared the passing bar.',
      },
      {
        id: 'r-fallback',
        ending: 'Incomplete',
        feedback: 'The walkthrough ended without a clear result.',
      },
    ],
    nodes: [
      // ─────────────────────────── HUB ───────────────────────────
      {
        id: 'n-index',
        type: 'start',
        position: { x: 80, y: 80 },
        data: {
          title: '🧪 Index: Builder Test Harness',
          content:
            '# 🧪 Builder Test Harness\n\n*What this tests:* one load that touches **every builder surface**. Jump into any section below, **or** walk it end-to-end. Every Scene has a forward path, and the Done outcome links back here.\n\n- **A. Modes & presentation:** Decision variants, Slides, Quiz, Video, Image, Custom\n- **B. Logic & effects:** Scene rules and a computed-driven guarded path\n- **C. Inputs & variables:** Ask for input and see every variable type bound\n- **D. Markup & preview**: headings/lists/code/callouts, bindings, filters, security\n\nOn a phone, choose **More**, then **Full editor**. Open a Decision Scene, compare Scenario Settings with the Style lens, and use Reset to return a Scene control to its inherited value. In Preview, try Zoom out, Zoom in, Reset, and Fit. For Image and Video, choose Clean before changing zoom. Use Test this scene, then Launch test, to compare the Player. Presenter, facilitation, and AI edit tools live in their host surfaces rather than inside this Scenario. Manage saved runs from Scenario Home or Results.\n\nSanity binding (resolves to *{% $playerName %}*).',
          contentType: 'markdown',
          outputs: [
            { id: 'o-go-a', type: 'button', label: 'A: Modes →', order: 0 },
            { id: 'o-go-b', type: 'button', label: 'B: Logic & effects →', order: 1 },
            { id: 'o-go-c', type: 'button', label: 'C: Inputs & variables →', order: 2 },
            { id: 'o-go-d', type: 'button', label: 'D: Markup & preview →', order: 3 },
          ],
        },
      },

      // ─────────────── A. MODES & PRESENTATION (8 scenes) ───────────────
      {
        id: 'n-a-decision',
        type: 'decision',
        position: { x: 360, y: 40 },
        data: {
          title: 'A1: Decision Mode',
          sceneMode: 'decision',
          content:
            "# A1: Short docked Decision\n\nA short prompt keeps the Scene compact while its choices remain available below the continuous canvas. Compare this Scene override with the Scenario defaults in Style, then use Reset to return each field to the Scenario value.\n\nAn alert fires. What's your first move?",
          contentType: 'markdown',
          presentation: {
            decision: { v: 1, width: 'narrow', density: 'compact', placement: 'docked' },
          },
          outputs: [
            { id: 'o-a-triage', type: 'button', label: 'Triage the alert', order: 0 },
            { id: 'o-a-escalate', type: 'button', label: 'Escalate to the lead', order: 1 },
            { id: 'o-a-contain', type: 'button', label: 'Contain the host', order: 2 },
          ],
        },
      },
      {
        id: 'n-a-decision-long',
        type: 'decision',
        position: { x: 620, y: 40 },
        data: {
          title: 'A2: Long docked Decision',
          sceneMode: 'decision',
          content:
            '# A2: Long docked Decision\n\n## Incident briefing\n\nA fictional regional service desk reports a cluster of account lockouts shortly after an ordinary maintenance window. No private or real-world organization data is used in this example.\n\nThe first review shows several signals that need calm triage rather than an immediate conclusion:\n\n- Sign-in attempts came from multiple networks.\n- A scheduled identity-system change finished earlier in the evening.\n- Two affected people were traveling.\n- Monitoring has not confirmed data access or movement.\n\n## What the team knows\n\nThe help desk has preserved timestamps and ticket notes. The identity team can compare the maintenance record with authentication events, while the incident lead keeps the response proportionate to confirmed evidence.\n\n## What remains uncertain\n\nThe lockouts may share one cause, or routine travel and maintenance may explain part of the pattern. The next action should preserve evidence, avoid disrupting unaffected accounts, and create a clear handoff for deeper review.\n\nScroll through the briefing. The Scene remains one continuous surface, and the choice stays available below without covering the content.',
          contentType: 'markdown',
          presentation: {
            decision: { v: 1, width: 'wide', density: 'relaxed', placement: 'docked' },
          },
          outputs: [
            {
              id: 'o-a-long-next',
              type: 'button',
              label: 'Continue to inherited presentation',
              order: 0,
            },
          ],
        },
      },
      {
        id: 'n-a-decision-inherited',
        type: 'decision',
        position: { x: 880, y: 40 },
        data: {
          title: 'A3: After-content and inline choices',
          sceneMode: 'decision',
          content:
            '# A3: After-content and inline choices\n\nThis Scene has no presentation override, so Style names the Scenario as the source for comfortable width, relaxed density, and after-content placement.\n\nYou can [review the authentication timeline now](choice:o-a-inline) from this sentence. That inline choice takes precedence over the general placement and is not repeated below.',
          contentType: 'markdown',
          outputs: [
            { id: 'o-a-inline', type: 'button', label: 'Review the timeline', order: 0 },
            {
              id: 'o-a-unplaced',
              type: 'button',
              label: 'Continue without opening the timeline',
              order: 1,
            },
          ],
        },
      },
      {
        id: 'n-a-slides',
        type: 'node',
        position: { x: 1140, y: 40 },
        data: {
          title: 'A4: Slides Mode',
          sceneMode: 'slides',
          contentType: 'slides',
          content:
            '# A4: Slides Mode\n\nUse Previous slide and Next slide below the deck. The Scenario’s Continue choice appears after the final slide.\n\n---\n\n## Slide 2: Detect\n\n- Signal fires\n- Analyst reviews\n- Severity assigned\n\n---\n\n## Slide 3: Respond\n\nContain → eradicate → recover. Then continue the walk.',
          outputs: [{ id: 'o-a-slides-next', type: 'button', label: 'Continue →', order: 0 }],
        },
      },
      {
        id: 'n-a-quiz',
        type: 'node',
        position: { x: 1400, y: 40 },
        data: {
          title: 'A5: Quiz Mode',
          sceneMode: 'quiz',
          content:
            '# A5: Quiz Mode\n\nChoose an answer to see Quiz feedback and a pre-wired score effect. The correct answer adds to `score`, which feeds the outcome rules.\n\n**Q:** A sender domain is `it-support@company-security.net` but your org is `@yourcompany.com`. What is it?',
          contentType: 'markdown',
          outputs: [
            {
              id: 'o-a-correct',
              type: 'button',
              label: 'A spoofed sender (phishing)',
              order: 0,
              metadata: { mark: 'correct' },
            },
            {
              id: 'o-a-wrong',
              type: 'button',
              label: 'A normal internal email',
              order: 1,
              metadata: { mark: 'wrong' },
            },
          ],
        },
      },
      {
        id: 'n-a-video',
        type: 'node',
        position: { x: 1660, y: 40 },
        data: {
          title: 'A6: Video Mode: Local clip',
          sceneMode: 'video',
          content:
            '# A6: Video Mode: Local clip\n\nAuthoring stays at 100% so regions remain accurate. Choose Clean to inspect other Preview zoom levels. The same-origin clip loads without contacting a remote provider.\n\n[Video](video:stage)\n\nPlay the clip, then click **Continue to Image** on the video from 1 second onward.',
          contentType: 'markdown',
          video: { src: '/test-assets/video-mode-smoke.webm', startAt: 0 },
          outputs: [
            {
              id: 'o-a-video-hotspot',
              type: 'area',
              label: 'Continue to Image',
              order: 0,
              source: { kind: 'hotspot', contentRef: { time: 1 } },
              metadata: {
                region: {
                  x: 25,
                  y: 12,
                  w: 50,
                  h: 76,
                  start: 1,
                  end: null,
                  color: 0,
                  reveal: 'always',
                  showLabel: true,
                },
              },
            },
          ],
        },
      },
      {
        id: 'n-a-image',
        type: 'node',
        position: { x: 1920, y: 40 },
        data: {
          title: 'A7: Image Mode',
          sceneMode: 'image',
          content:
            '# A7: Image Mode\n\nImage authoring stays at 100% so regions remain accurate. Choose Clean to inspect other Preview zoom levels. Add a non-sensitive local image if you want to draw a region.',
          contentType: 'markdown',
          outputs: [
            { id: 'o-a-image-next', type: 'button', label: 'Continue to Custom', order: 0 },
          ],
        },
      },
      {
        id: 'n-a-custom',
        type: 'node',
        position: { x: 2180, y: 40 },
        data: {
          title: 'A8: Custom Mode',
          sceneMode: 'custom',
          content:
            '# A8: Custom Mode\n\nCustom exposes the complete Scene source: markup, bindings, and logic without a simplified projection.\n\nInline binding: score is **{% $score %}**, severity is **{% $severity %}**.\n\nConditional (cross-engine form):\n\n{% if passed %}✅ You\'re currently passing.{% else %}❌ Not passing yet.{% endif %}\n\n```json\n{ "note": "Custom Mode exposes all three layers at once" }\n```',
          contentType: 'markdown',
          outputs: [
            { id: 'o-a-custom-next', type: 'button', label: 'Continue → (to Logic)', order: 0 },
          ],
        },
      },

      // ─────────────── B. LOGIC & EFFECTS (2 scenes) ───────────────
      {
        id: 'n-b-rules',
        type: 'node',
        position: { x: 360, y: 300 },
        data: {
          title: 'B1: Scene rules (WHEN/IF/DO)',
          content:
            '# B1: Scene rules\n\n*What this tests:* the **Rules** lens + the WHEN/IF/DO editor. This Scene has lifecycle rules:\n\n- **Arrive**, IF `score < 1000` DO `inc score by 5`\n- **Leave**, IF `passed` DO `set flag alarm`\n\nArrive here and `score` climbs by 5. Current score: **{% $score %}**.',
          contentType: 'markdown',
          logic: {
            enterIf: { '<': [{ var: 'score' }, 1000] },
            onEnter: [{ type: 'inc', var: 'score', value: 5 }],
            exitIf: { var: 'passed' },
            onExit: [{ type: 'setFlag', var: 'alarm' }],
          },
          outputs: [{ id: 'o-b-rules-next', type: 'button', label: 'Continue →', order: 0 }],
        },
      },
      {
        id: 'n-b-computed',
        type: 'node',
        position: { x: 620, y: 300 },
        data: {
          title: 'B2: Computed value + guarded path',
          content:
            '# B2: Computed value + guarded path\n\n*What this tests:* a **computed** value (`breachConfirmed` = score ≥ 80 AND passed) used in BOTH conditional content and a guarded path.\n\n**Guarded paths (inline placement):** you can [enter the breach room](choice:o-b-breach): a *guarded* path that reads as plain prose the moment its condition fails, or just [continue on](choice:o-b-continue). Same two choices as the buttons, now placed *inside* the sentence (toggle `passed` off in the Explorer to watch the first one drop to prose).\n\nConditional content reading the computed value:\n\n{% if breachConfirmed %}\n\n🔓 **Breach confirmed**: the guarded path below is available.\n\n{% else %}\n\n🔒 Breach not confirmed: the guarded path is disabled.\n\n{% endif %}',
          contentType: 'markdown',
          outputs: [
            {
              id: 'o-b-breach',
              type: 'button',
              label: 'Enter the breach room (needs confirmed breach)',
              order: 0,
            },
            { id: 'o-b-continue', type: 'button', label: 'Continue →', order: 1 },
          ],
        },
      },

      // ─────────────── C. INPUTS & VARIABLES (2 scenes) ───────────────
      {
        id: 'n-c-input',
        type: 'node',
        position: { x: 360, y: 560 },
        data: {
          title: 'C1: Ask for input (capture)',
          content:
            "# C1: Ask for input\n\n*What this tests:* an **ask-for-input** element: a choice element that captures the entered value into a variable. Pick a severity; on submit it captures into `severity` (via the Scene's `onExit` capture) and routes forward.",
          contentType: 'markdown',
          logic: {
            onExit: [{ type: 'capture', var: 'severity', from: 'eventValue' }],
          },
          outputs: [
            {
              id: 'o-c-severity',
              type: 'enum',
              label: 'Set severity and continue →',
              order: 0,
              input: {
                var: 'severity',
                options: ['Low', 'Medium', 'High', 'Critical'],
                required: true,
              },
            },
          ],
        },
      },
      {
        id: 'n-c-bindings',
        type: 'node',
        position: { x: 620, y: 560 },
        data: {
          title: 'C2: Every variable type bound',
          content:
            '# C2: Every variable type bound\n\n*What this tests:* the Explorer **Variables** view + the **Reads** lens: one binding per declared type.\n\n- **number** (score): {% $score %}\n- **number** (ratio): {% $ratio %}\n- **boolean** (passed): {% $passed %}\n- **boolean** (alarm flag): {% $alarm %}\n- **enum** (severity): {% $severity %}\n- **list** (tags): {% $tags[0] %}, {% $tags[1] %}: count {% $tags.length %}\n- **text** (playerName): {% $playerName %}\n- **computed** (breachConfirmed): {% $breachConfirmed %}',
          contentType: 'markdown',
          outputs: [
            { id: 'o-c-bindings-next', type: 'button', label: 'Continue → (to Markup)', order: 0 },
          ],
        },
      },

      // ─────────────── D. MARKUP + LIVE PREVIEW (3 scenes) ───────────────
      {
        id: 'n-d-markup',
        type: 'node',
        position: { x: 360, y: 820 },
        data: {
          title: 'D1: Markup basics + callouts',
          content:
            '# D1: Markup basics + callouts\n\n*What this tests:* live preview + chips light up on standard markup. Expected: every element renders in Legacy/Markdoc; remark has no GFM so ~~strikethrough~~ stays literal there. Callout boxes render under **Markdoc only**.\n\n## Heading 2\n### Heading 3\n\n**bold**, *italic*, ~~strike~~, `inline code`\n\n- alpha\n- bravo\n- charlie\n\n1. one\n2. two\n3. three\n\n> Blockquote with a [link](https://example.com).\n\n```js\nconst x = 1; // fenced code block\n```\n\n{% callout type="info" %}\n**Info.** This box only appears under Markdoc.\n{% /callout %}\n\n{% callout type="warning" %}\n**Warning.** Markdoc-only styling.\n{% /callout %}',
          contentType: 'markdown',
          outputs: [{ id: 'o-d-markup-next', type: 'button', label: 'Continue →', order: 0 }],
        },
      },
      {
        id: 'n-d-bindings',
        type: 'node',
        position: { x: 620, y: 820 },
        data: {
          title: 'D2: Bindings, filters & engine notes',
          content:
            '# D2: Bindings, filters, engine differences\n\n*What this tests:* bindings in BOTH syntaxes, filters, wiki-links, and the per-engine differences. Flip **Settings → Lab → Markup engine** and compare.\n\nLegacy / remark bindings:\n\n- name: {{ playerName }}\n- score: {{ score }}\n- first tag: {{ tags.0 }}, count: {{ tags.length }}\n\nMarkdoc bindings:\n\n- name: {% $playerName %}\n- score: {% $score %}\n- first tag: {% $tags[0] %}\n\nFilters (all three engines, but in TWO syntaxes; the pipe form is literal text on Markdoc, and the call form is literal text on Legacy/remark):\n\nLegacy / remark pipe form:\n\n- round: {{ ratio | round }}: 0.8667 → 1\n- round:2: {{ ratio | round:2 }} → 0.87\n- upper: {{ playerName | upper }} → RILEY\n- default: {{ missingVar | default:none }} → none\n\nMarkdoc call form:\n\n- round: {% round($ratio) %}: 0.8667 → 1\n- upper: {% upper($playerName) %} → RILEY\n- default: {% default($missingVar, "none") %} → none\n\nWiki-links (**remark only** renders `[[ ]]`; Legacy/Markdoc print literally):\n\n- [[D1: Markup basics + callouts]]\n- [[C2: Every variable type bound|jump to bindings]]',
          contentType: 'markdown',
          outputs: [{ id: 'o-d-bindings-next', type: 'button', label: 'Continue →', order: 0 }],
        },
      },
      {
        id: 'n-d-security',
        type: 'node',
        position: { x: 880, y: 820 },
        data: {
          title: 'D3: Security smoke (inert)',
          content:
            "# D3: Security smoke\n\n*What this tests:* everything below must render **inert**: no alert dialog in any engine. Payloads appear as harmless text or vanish.\n\nBinding carrying an XSS payload (var `xssPayload`):\n\n- Legacy / remark: {{ xssPayload }}\n- Markdoc: {% $xssPayload %}\n\nRaw inline HTML in the source:\n\n<img src=x onerror=\"alert('xss-img')\">\n\n<script>alert('xss-script')</script>\n\n> Legacy strips the script (DOMPurify); remark drops raw HTML at the parser; Markdoc drops unknown HTML nodes. No alert fires.",
          contentType: 'markdown',
          outputs: [
            { id: 'o-d-security-next', type: 'button', label: 'Continue → (to Done)', order: 0 },
          ],
        },
      },

      // ─────────────────────────── DONE ───────────────────────────
      {
        id: 'n-done',
        type: 'outcome',
        position: { x: 1140, y: 820 },
        data: {
          title: 'Done ✅',
          content:
            '# Done ✅\n\nYou walked the whole harness. Final score: **{% $score %}**. Breach confirmed: **{% $breachConfirmed %}**.\n\nEvery builder surface got exercised. Reload the harness to jump into any section again.',
          contentType: 'markdown',
          // Terminal outcome — no outputs (an outcome is a dead end per the data
          // model). It used to carry a "↩ Back to index" output whose edge routed
          // to n-index, the START node; the entry node renders no target handle,
          // so Svelte Flow rejected that edge ("target handle id: null").
          outputs: [],
          outcome: { type: 'success', feedback: 'Harness walkthrough complete.' },
        },
      },
    ],
    edges: [
      // hub jumps → first Scene of each section
      { id: 'e-idx-a', source: 'n-index', target: 'n-a-decision', sourceHandle: 'o-go-a' },
      { id: 'e-idx-b', source: 'n-index', target: 'n-b-rules', sourceHandle: 'o-go-b' },
      { id: 'e-idx-c', source: 'n-index', target: 'n-c-input', sourceHandle: 'o-go-c' },
      { id: 'e-idx-d', source: 'n-index', target: 'n-d-markup', sourceHandle: 'o-go-d' },

      // A: Modes — Decision variants converge into the remaining Mode chain
      {
        id: 'e-a-triage',
        source: 'n-a-decision',
        target: 'n-a-decision-long',
        sourceHandle: 'o-a-triage',
      },
      {
        id: 'e-a-escalate',
        source: 'n-a-decision',
        target: 'n-a-decision-long',
        sourceHandle: 'o-a-escalate',
      },
      {
        id: 'e-a-contain',
        source: 'n-a-decision',
        target: 'n-a-decision-long',
        sourceHandle: 'o-a-contain',
      },
      {
        id: 'e-a-long',
        source: 'n-a-decision-long',
        target: 'n-a-decision-inherited',
        sourceHandle: 'o-a-long-next',
      },
      {
        id: 'e-a-inline',
        source: 'n-a-decision-inherited',
        target: 'n-a-slides',
        sourceHandle: 'o-a-inline',
      },
      {
        id: 'e-a-unplaced',
        source: 'n-a-decision-inherited',
        target: 'n-a-slides',
        sourceHandle: 'o-a-unplaced',
      },
      {
        id: 'e-a-slides',
        source: 'n-a-slides',
        target: 'n-a-quiz',
        sourceHandle: 'o-a-slides-next',
      },
      {
        id: 'e-a-correct',
        source: 'n-a-quiz',
        target: 'n-a-video',
        sourceHandle: 'o-a-correct',
        data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 10 }] } },
      },
      { id: 'e-a-wrong', source: 'n-a-quiz', target: 'n-a-video', sourceHandle: 'o-a-wrong' },
      {
        id: 'e-a-video-hotspot',
        source: 'n-a-video',
        target: 'n-a-image',
        sourceHandle: 'o-a-video-hotspot',
      },
      {
        id: 'e-a-image',
        source: 'n-a-image',
        target: 'n-a-custom',
        sourceHandle: 'o-a-image-next',
      },
      {
        id: 'e-a-custom',
        source: 'n-a-custom',
        target: 'n-b-rules',
        sourceHandle: 'o-a-custom-next',
      },

      // B: Logic & effects — a guarded path + a plain continue, both → C
      {
        id: 'e-b-rules',
        source: 'n-b-rules',
        target: 'n-b-computed',
        sourceHandle: 'o-b-rules-next',
      },
      {
        id: 'e-b-breach',
        source: 'n-b-computed',
        target: 'n-c-input',
        sourceHandle: 'o-b-breach',
        data: {
          logic: {
            visibility: {
              condition: { var: 'breachConfirmed' },
              gate: 'disable',
              reason: 'only available once the breach is confirmed (score ≥ 80 and passed)',
            },
          },
        },
      },
      {
        id: 'e-b-continue',
        source: 'n-b-computed',
        target: 'n-c-input',
        sourceHandle: 'o-b-continue',
      },

      // C: Inputs — the input Scene routes forward on submit (eventless edge)
      { id: 'e-c-input', source: 'n-c-input', target: 'n-c-bindings' },
      {
        id: 'e-c-bindings',
        source: 'n-c-bindings',
        target: 'n-d-markup',
        sourceHandle: 'o-c-bindings-next',
      },

      // D: Markup — linear chain to the Done outcome
      {
        id: 'e-d-markup',
        source: 'n-d-markup',
        target: 'n-d-bindings',
        sourceHandle: 'o-d-markup-next',
      },
      {
        id: 'e-d-bindings',
        source: 'n-d-bindings',
        target: 'n-d-security',
        sourceHandle: 'o-d-bindings-next',
      },
      {
        id: 'e-d-security',
        source: 'n-d-security',
        target: 'n-done',
        sourceHandle: 'o-d-security-next',
      },
    ],
    settings: {
      allowReplay: true,
      showProgress: true,
      mode: 'advanced',
      presentation: {
        decision: {
          v: 1,
          width: 'comfortable',
          density: 'relaxed',
          placement: 'after-content',
        },
      },
    },
    variables: [
      { id: 'playerName', label: 'Player name', type: 'string', initial: 'Riley' },
      { id: 'score', label: 'Score', type: 'number', initial: 87 },
      { id: 'ratio', label: 'Ratio', type: 'number', initial: 0.8667 },
      { id: 'passed', label: 'Passed', type: 'boolean', initial: true },
      { id: 'alarm', label: 'Alarm', type: 'boolean', initial: false },
      {
        id: 'severity',
        label: 'Severity',
        type: 'enum',
        enumValues: ['Low', 'Medium', 'High', 'Critical'],
        initial: 'High',
      },
      { id: 'tags', label: 'Tags', type: 'list', initial: ['phishing', 'priority-1', 'exfil'] },
      {
        id: 'xssPayload',
        label: 'XSS payload (security test)',
        type: 'string',
        initial: '<img src=x onerror=alert(1)>',
      },
    ],
  };

  // Fresh ids per call: new scenario id + remapped node ids (edges + startNodeId
  // rewired to match). Output ids / sourceHandles stay as-is — they're node-local,
  // and edges reference output ids (unchanged), not node ids. So every
  // edge.sourceHandle still names a real output on its (remapped) source node.
  const idMap = new Map(base.nodes.map((n) => [n.id, uuidv4()]));
  const remap = (id: string) => idMap.get(id) ?? id;

  return {
    ...base,
    id: uuidv4(),
    startNodeId: base.startNodeId ? remap(base.startNodeId) : undefined,
    nodes: base.nodes.map((n) => ({ ...n, id: remap(n.id) })),
    edges: base.edges.map((e) => ({
      ...e,
      id: uuidv4(),
      source: remap(e.source),
      target: remap(e.target),
    })),
  };
}
