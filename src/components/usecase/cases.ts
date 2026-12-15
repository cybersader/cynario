import { LOGIC_SAMPLE_SCENARIO_ID, SAMPLE_SCENARIO_ID } from '@/lib/sampleScenario';

// Canonical public catalog for every use-case route and card. Decorative color
// values use the existing semantic token palette rather than page-local hex.
export type UseCaseProminence = 'lead' | 'featured' | 'standard';
export type UseCaseAvailability = 'playable-starter' | 'buildable-now' | 'scenario-idea';

export interface StarterCoordinate {
  sourceId: 'examples';
  entryId: string;
}

export interface Availability {
  kind: UseCaseAvailability;
  starter?: StarterCoordinate;
}

export interface UseCaseAudienceItem {
  title: string;
  description: string;
}

export interface UseCaseShapeItem {
  icon: string;
  title: string;
  description: string;
  availability: Availability;
}

export interface UseCaseFit {
  eyebrow: string;
  heading: string;
  supports: string[];
  limitations: string[];
  securityLink?: boolean;
}

export interface UseCase {
  slug: string;
  icon: string;
  color: string;
  title: string;
  line: string;
  prominence: UseCaseProminence;
  availability: Availability;
  example: UseCaseShapeItem;
  detail: {
    lede: string;
    audience: {
      heading: string;
      items: UseCaseAudienceItem[];
    };
    shapes: {
      heading: string;
      intro: string;
      items: UseCaseShapeItem[];
    };
    fit: UseCaseFit;
  };
}

export const AVAILABILITY_LABELS: Record<UseCaseAvailability, string> = {
  'playable-starter': 'Playable starter',
  'buildable-now': 'Buildable now',
  'scenario-idea': 'Scenario idea',
};

export const USE_CASE_COLORS = {
  accent: 'rgb(var(--accent))',
  info: 'rgb(var(--info))',
  success: 'rgb(var(--success))',
  warning: 'rgb(var(--warning))',
  failure: 'rgb(var(--failure))',
} as const;

export const ucIcons: Record<string, string> = {
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z"/>',
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
  cap: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c0 1 2.7 2.5 6 2.5s6-1.5 6-2.5v-5"/>',
  policy: '<path d="M9 12l2 2 4-4"/><path d="M5 5h14v16l-7-3-7 3z"/>',
  play: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M10 8.5l4 2.5-4 2.5z"/>',
  support: '<path d="M4 12a8 8 0 0 1 16 0v5a3 3 0 0 1-3 3h-2v-6h5M4 12v5a3 3 0 0 0 3 3h2v-6H4"/>',
  alert:
    '<path d="M10.3 4l-7 12a2 2 0 0 0 1.7 3h14a2 2 0 0 0 1.7-3l-7-12a2 2 0 0 0-3.4 0z"/><path d="M12 9v4m0 4h.01"/>',
  game: '<rect x="2" y="7" width="20" height="11" rx="4"/><path d="M7 12h3M8.5 10.5v3M15 11h.01M18 13h.01"/>',
  trophy:
    '<path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4zM7 6H4.5v1A2.5 2.5 0 0 0 7 9.5M17 6h2.5v1A2.5 2.5 0 0 1 17 9.5"/>',
  table:
    '<path d="M3 9h18M9 9v11M15 9v11M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/>',
};

export const shapeIcons: Record<string, string> = {
  user: '<circle cx="12" cy="7" r="4"/><path d="M5.5 21a6.5 6.5 0 0 1 13 0"/>',
  checklist:
    '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M8.5 13l2 2 4-4"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.3 7.3L4 21l1.7-5.7A8 8 0 1 1 21 12z"/>',
  book: '<path d="M6 4h11a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M8 4v16"/>',
  branch:
    '<circle cx="6" cy="6" r="2.4"/><circle cx="6" cy="18" r="2.4"/><circle cx="17" cy="8" r="2.4"/><path d="M6 8.4v7.2M6 12h6a5 5 0 0 0 5-4"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
  alert:
    '<path d="M10.3 4l-7 12a2 2 0 0 0 1.7 3h14a2 2 0 0 0 1.7-3l-7-12a2 2 0 0 0-3.4 0z"/><path d="M12 9v4m0 4h.01"/>',
  shieldCheck:
    '<path d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  rocket:
    '<path d="M12 3c3 1 6 4 6 9l-2 2H8l-2-2c0-5 3-8 6-9z"/><path d="M9 16l-2 4M15 16l2 4M12 15v5"/><circle cx="12" cy="9" r="1.4"/>',
  support: '<path d="M4 12a8 8 0 0 1 16 0v5a3 3 0 0 1-3 3h-2v-6h5M4 12v5a3 3 0 0 0 3 3h2v-6H4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  game: '<rect x="2" y="7" width="20" height="11" rx="4"/><path d="M7 12h3M8.5 10.5v3M15 11h.01M18 13h.01"/>',
  star: '<path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.2l5.9-.9z"/>',
  trophy:
    '<path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4zM7 6H4.5v1A2.5 2.5 0 0 0 7 9.5M17 6h2.5v1A2.5 2.5 0 0 1 17 9.5"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
};

const BUILDABLE: Availability = { kind: 'buildable-now' };
const IDEA: Availability = { kind: 'scenario-idea' };
const starter = (entryId: string): Availability => ({
  kind: 'playable-starter',
  starter: { sourceId: 'examples', entryId },
});
const audience = (title: string, description: string): UseCaseAudienceItem => ({
  title,
  description,
});
const shape = (
  icon: string,
  title: string,
  description: string,
  availability: Availability = IDEA
): UseCaseShapeItem => ({ icon, title, description, availability });

interface UseCaseInput extends Omit<UseCase, 'example'> {
  detail: Omit<UseCase['detail'], 'shapes'> & {
    shapes: UseCase['detail']['shapes'];
  };
}

function defineUseCase(input: UseCaseInput): UseCase {
  const example = input.detail.shapes.items[0];
  if (!example) throw new Error(`Use case ${input.slug} needs at least one Scenario shape.`);
  return { ...input, example };
}

const S = shapeIcons;

export const cases: UseCase[] = [
  defineUseCase({
    slug: 'tabletop',
    icon: ucIcons.table,
    color: USE_CASE_COLORS.accent,
    title: 'Tabletop exercises',
    line: 'Guide a team through a branching incident, record each call, and reveal what follows.',
    prominence: 'lead',
    availability: BUILDABLE,
    detail: {
      lede: 'A facilitated tabletop turns a hypothetical incident into a structured conversation. Cynario can present branching injections, preserve alternate paths, and let the facilitator select the response the room agrees to explore.',
      audience: {
        heading: 'For everyone around the table',
        items: [
          audience(
            'Facilitators & exercise leads',
            'Move a discussion from one injection and decision to the next without exposing every later branch.'
          ),
          audience(
            'Leadership & cross-functional teams',
            'Reason together through legal, communications, operations, and executive tradeoffs.'
          ),
          audience(
            'Risk & resilience programs',
            'Build an editable exercise that can be revised and replayed with another team or incident.'
          ),
        ],
      },
      shapes: {
        heading: 'What a tabletop can look like',
        intro:
          'These are illustrative Scenario shapes. Cynario supplies the general branching canvas; it does not claim a bundled tabletop pack.',
        items: [
          shape(
            ucIcons.table,
            'Vendor breach tabletop',
            'A supplier reports a compromise. The room weighs disclosure, containment, and communications before the facilitator selects the path.'
          ),
          shape(
            S.alert,
            'Crisis communications exercise',
            'A story may break soon. The team compares what to say, when to say it, and what each response changes.'
          ),
          shape(
            S.branch,
            'Cross-functional incident case',
            'Different functions bring competing priorities to one evolving situation and compare the consequences of each call.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Structured branching for a facilitated conversation',
        supports: [
          'Branching injections',
          'Facilitator-selected responses',
          'Replay',
          'Editable paths',
        ],
        limitations: [
          'No built-in team voting',
          'No attendance tracking',
          'No exercise timing suite',
          'No formal after-action reporting',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'security-drills',
    icon: ucIcons.shield,
    color: USE_CASE_COLORS.info,
    title: 'Security drills',
    line: 'Practice incident-response and awareness decisions before the pressure is real.',
    prominence: 'featured',
    availability: starter(SAMPLE_SCENARIO_ID),
    detail: {
      lede: 'Security rehearsal is useful when people can make a decision, see the consequence, and replay another path. Cynario supports conditional state and scoring, while real procedures and live security controls remain external.',
      audience: {
        heading: 'For the people who prepare the response',
        items: [
          audience(
            'SOC & incident-response teams',
            'Rehearse decisions and handoffs before the real incident creates time pressure.'
          ),
          audience(
            'Security-awareness leads',
            'Turn phishing and social-engineering lessons into choices with visible consequences.'
          ),
          audience(
            'CISOs & exercise facilitators',
            'Use a branching case for discussion while keeping Scenario files under local control.'
          ),
        ],
      },
      shapes: {
        heading: 'What a security drill can look like',
        intro:
          'One bundled phishing starter is directly playable here. The other cards are Scenario ideas, not additional Marketplace entries.',
        items: [
          shape(
            S.mail,
            'Spot the Phish',
            'Inspect a suspicious message, choose how to respond, and see where the decision leads.',
            starter(SAMPLE_SCENARIO_ID)
          ),
          shape(
            S.alert,
            'Ransomware response drill',
            'Choose whether to isolate, escalate, or gather more information, then follow the selected response.'
          ),
          shape(
            S.shieldCheck,
            'IR runbook walkthrough',
            'Guide an analyst through containment and recovery decisions while pointing back to the authoritative procedure.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Decision practice with state and replay',
        supports: [
          'Decisions',
          'Conditional paths',
          'State',
          'Scoring',
          'Replay',
          'Two verified phishing starters across the public catalog',
        ],
        limitations: [
          'Not a live security control',
          'Not an authoritative procedure',
          'Sharing can expose ordinary network metadata',
        ],
        securityLink: true,
      },
    },
  }),
  defineUseCase({
    slug: 'onboarding',
    icon: ucIcons.users,
    color: USE_CASE_COLORS.accent,
    title: 'Onboarding',
    line: 'Guide a new hire through role-specific situations, resources, and next steps.',
    prominence: 'featured',
    availability: BUILDABLE,
    detail: {
      lede: 'A branching orientation can let a new hire choose a role, follow relevant instructions, and explore common workplace situations. Account setup, approvals, personnel records, and completion evidence stay with the systems that own them.',
      audience: {
        heading: 'For the people who welcome new hires',
        items: [
          audience(
            'People & HR teams',
            'Turn part of the day-one document stack into an active orientation path.'
          ),
          audience(
            'Team leads & managers',
            'Give different roles different routes through shared workplace context.'
          ),
          audience(
            'IT & security onboarding',
            'Practice setup and security choices while linking to the real provisioning process.'
          ),
        ],
      },
      shapes: {
        heading: 'What onboarding can look like',
        intro:
          'Each card is a Scenario idea that the current Builder and Player can support; none is claimed as a playable starter.',
        items: [
          shape(
            S.user,
            'Your first week',
            'Move from laptop setup to the first team meeting along a route selected for the role.'
          ),
          shape(
            S.checklist,
            'Practice the setup sequence',
            'Present an expected order for email, MFA, and team tools with links to the real systems.'
          ),
          shape(
            S.chat,
            'Who to ask for what',
            'Choose where a workplace question belongs and learn the correct handoff.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Branching orientation beside the systems of record',
        supports: [
          'Role-selected routes',
          'Instructions',
          'Media',
          'Links',
          'Branching orientation',
        ],
        limitations: [
          'No identity verification',
          'No account provisioning',
          'No approval workflow',
          'No personnel record',
          'No completion certification',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'teaching',
    icon: ucIcons.cap,
    color: USE_CASE_COLORS.success,
    title: 'Teaching & courses',
    line: 'Turn a lesson or case study into decisions learners can explore and revisit.',
    prominence: 'featured',
    availability: BUILDABLE,
    detail: {
      lede: 'A branching case asks the learner to commit to an interpretation, see feedback or a consequence, and return with more context. It can sit beside a course without becoming the roster, gradebook, or assignment system.',
      audience: {
        heading: 'For educators and course builders',
        items: [
          audience(
            'Instructors & trainers',
            'Turn a static case study into a decision exercise for individual play or group discussion.'
          ),
          audience(
            'Curriculum & L&D designers',
            'Build a replayable learning case that complements existing course tools.'
          ),
          audience(
            'Students & self-learners',
            'Compare more than one line of reasoning after seeing the result of the first attempt.'
          ),
        ],
      },
      shapes: {
        heading: 'What a teaching Scenario can look like',
        intro:
          'These illustrative cases use the shipped branching, feedback, state, and replay capabilities.',
        items: [
          shape(
            S.book,
            'Diagnose the case',
            'Study a patient chart, failing system, or historical crisis, then follow the consequences of a diagnosis.'
          ),
          shape(
            S.branch,
            'Compare interpretations',
            'Choose between competing readings and test where each assumption holds or breaks.'
          ),
          shape(
            S.checklist,
            'Work the problem step by step',
            'Break a method into decisions and explanations rather than jumping straight to an answer.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Explorable cases with feedback and replay',
        supports: ['Branching cases', 'Feedback', 'Replay', 'Stateful outcomes'],
        limitations: [
          'No roster',
          'No gradebook',
          'No assignment administration',
          'No managed LMS progression',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'compliance',
    icon: ucIcons.policy,
    color: USE_CASE_COLORS.info,
    title: 'Compliance & policy',
    line: 'Turn a policy dilemma into a fictional judgment call people can practice and discuss.',
    prominence: 'featured',
    availability: BUILDABLE,
    detail: {
      lede: 'Policy practice works best when the fictional situation points back to the authoritative rule. Cynario can make the judgment call interactive without claiming legal authority, identity proof, certification, or compliance-grade completion evidence.',
      audience: {
        heading: 'For the people who explain the policy',
        items: [
          audience(
            'Compliance & privacy officers',
            'Attach policy language to a fictional workplace decision and its consequences.'
          ),
          audience(
            'Legal & risk teams',
            'Explore gray-area judgment calls without presenting the Scenario as legal advice.'
          ),
          audience(
            'Managers introducing a policy',
            'Start a discussion with a short what-would-you-do case, then return to the authoritative document.'
          ),
        ],
      },
      shapes: {
        heading: 'What policy practice can look like',
        intro:
          'These are Scenario ideas for practice and explanation, not existing policy files or certified training.',
        items: [
          shape(
            S.doc,
            'Handle the data request',
            'Work through identity checks, scope, and escalation in a fictional request, then compare the path with the real procedure.'
          ),
          shape(
            S.alert,
            'Report it or ask first?',
            'Explore a possible conflict of interest and the consequence of seeking guidance early or waiting.'
          ),
          shape(
            S.shieldCheck,
            'The out-of-policy shortcut',
            'Compare a tempting workaround with the safer process the policy describes.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Practice the judgment behind a rule',
        supports: ['Fictional judgment calls', 'Policy-linked explanation', 'Alternate paths'],
        limitations: [
          'Not legal advice',
          'Not authoritative policy',
          'No identity proof',
          'No certification',
          'No compliance-grade completion evidence',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'demos',
    icon: ucIcons.play,
    color: USE_CASE_COLORS.warning,
    title: 'Demos & guided walkthroughs',
    line: 'Let a visitor choose which product story, role, or problem to explore next.',
    prominence: 'standard',
    availability: BUILDABLE,
    detail: {
      lede: 'A branching walkthrough lets a visitor steer toward the role, problem, or part of a product story that matters to them. The Scenario changes the narrative route; it does not identify visitors or synchronize their activity with a sales system.',
      audience: {
        heading: 'For teams that explain a product or process',
        items: [
          audience(
            'Sales engineers & account teams',
            'Prepare a guided narrative that can branch toward the workflow a prospect asks about.'
          ),
          audience(
            'Product marketing',
            'Combine prose, slides, video, images, and decisions in one self-guided story.'
          ),
          audience(
            'Founders & solo sellers',
            'Package a repeatable explanation that a visitor can navigate at their own pace.'
          ),
        ],
      },
      shapes: {
        heading: 'What a guided walkthrough can look like',
        intro:
          'These Scenario ideas show narrative routing, not visitor tracking or a specialist demo platform.',
        items: [
          shape(
            S.rocket,
            'Tour by selected role',
            'Let the visitor choose admin, practitioner, or executive and follow the corresponding story.'
          ),
          shape(
            S.branch,
            'Pick the problem to explore',
            'Start with a stated problem and route to the part of the story that addresses it.'
          ),
          shape(
            S.checklist,
            'Choose the next proof point',
            'Offer several product themes and let the visitor decide which one to explore first.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'A product or process story the visitor can steer',
        supports: [
          'Role-selected routes',
          'Problem-selected routes',
          'Prose',
          'Slides',
          'Video',
          'Images',
          'Decisions',
        ],
        limitations: [
          'No visitor identity',
          'No CRM synchronization',
          'No automatic engagement analytics',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'support',
    icon: ucIcons.support,
    color: USE_CASE_COLORS.success,
    title: 'Support playbooks',
    line: 'Turn troubleshooting logic into a guided sequence of questions, checks, and escalation paths.',
    prominence: 'standard',
    availability: BUILDABLE,
    detail: {
      lede: 'A branching job aid can ask the diagnostic question, follow the selected answer, and make escalation logic explicit. The help desk remains the system of record for the customer, ticket, and aggregate reporting.',
      audience: {
        heading: 'For support and service teams',
        items: [
          audience(
            'Support agents & tier one',
            'Follow a guided diagnostic path instead of searching several documents during a conversation.'
          ),
          audience(
            'Support leads & enablement',
            'Translate an experienced troubleshooter’s decisions into an editable Scenario.'
          ),
          audience(
            'Operations & quality teams',
            'Review the troubleshooting logic with agents and revise confusing branches.'
          ),
        ],
      },
      shapes: {
        heading: 'What a support playbook can look like',
        intro:
          'These Scenario ideas are editable decision aids, not synchronized help-desk records.',
        items: [
          shape(
            S.support,
            'Triage the ticket',
            'Start from the symptom, ask diagnostic questions, and branch toward the relevant check.'
          ),
          shape(
            S.checklist,
            'Guided troubleshooting',
            'Present common checks in a deliberate sequence and explain why each matters.'
          ),
          shape(
            S.branch,
            'Escalate or continue?',
            'Make the handoff decision explicit so agents can practice when to stop investigating.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Editable troubleshooting and escalation logic',
        supports: [
          'Branching diagnostic questions',
          'Explicit escalation paths',
          'Editable troubleshooting logic',
        ],
        limitations: [
          'No customer identity',
          'No ticket-system record',
          'No help-desk synchronization',
          'No aggregate support reporting',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'safety',
    icon: ucIcons.alert,
    color: USE_CASE_COLORS.failure,
    title: 'Safety & field drills',
    line: 'Discuss procedural and emergency choices in a low-stakes fictional Scenario.',
    prominence: 'standard',
    availability: BUILDABLE,
    detail: {
      lede: 'A playable Scenario can supplement hands-on safety instruction by rehearsing fictional choices and communication. It cannot validate routes, equipment use, or physical performance and does not replace a real drill.',
      audience: {
        heading: 'For the people who prepare teams for emergencies',
        items: [
          audience(
            'EHS & safety officers',
            'Use fictional branching practice between hands-on drills to revisit decision points.'
          ),
          audience(
            'Facilities & site leads',
            'Discuss building-specific situations while keeping the authoritative route in the real safety plan.'
          ),
          audience(
            'Field & frontline teams',
            'Practice initial calls and handoffs before applying the validated procedure in person.'
          ),
        ],
      },
      shapes: {
        heading: 'What a safety Scenario can look like',
        intro:
          'These low-stakes Scenario ideas support discussion and replay; they are not validated simulations or emergency instructions.',
        items: [
          shape(
            S.alert,
            'Evacuation decision discussion',
            'Choose a response to a fictional alarm, compare it with site guidance, and discuss what follows.'
          ),
          shape(
            S.clock,
            'The first two minutes',
            'Talk through the initial sequence for a fictional spill, fall, or fire.'
          ),
          shape(
            S.map,
            'Make the emergency call',
            'Rehearse what information to communicate, then return to the organization’s real guidance.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Low-stakes discussion before hands-on practice',
        supports: ['Low-stakes procedural discussion', 'Fictional emergency choices', 'Replay'],
        limitations: [
          'Does not replace site-specific instruction',
          'Does not validate routes',
          'Does not replace equipment practice',
          'Does not replace physical drills',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'games',
    icon: ucIcons.game,
    color: USE_CASE_COLORS.accent,
    title: 'Games & interactive stories',
    line: 'Build branching fiction where state and earlier decisions reshape later Scenes and endings.',
    prominence: 'standard',
    availability: BUILDABLE,
    detail: {
      lede: 'The same graph, state, conditional paths, and Player can support branching fiction with multiple endings. Authors keep a portable local export and choose their own distribution method.',
      audience: {
        heading: 'For storytellers and makers',
        items: [
          audience(
            'Writers & game makers',
            'Draft branching fiction visually and inspect the story graph instead of managing a tangle of links.'
          ),
          audience(
            'Educators using narrative',
            'Wrap a lesson in a fictional situation so decisions carry narrative weight.'
          ),
          audience(
            'Hobbyists & communities',
            'Create a small interactive story and distribute the exported Scenario through a channel you choose.'
          ),
        ],
      },
      shapes: {
        heading: 'What an interactive story can look like',
        intro:
          'These are illustrative story shapes built on the general Scenario engine, not hosted games or managed multiplayer titles.',
        items: [
          shape(
            S.game,
            'The lost expedition',
            'A branching adventure where choices change what the party carries and how the final Scene unfolds.'
          ),
          shape(
            S.book,
            'A mystery with several endings',
            'Gather clues across Scenes, then unlock accusations or explanations from what the player found.'
          ),
          shape(
            S.star,
            'Inventory and consequences',
            'Track items, allies, and earlier decisions as state that can reshape the finale.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Portable branching fiction on the general engine',
        supports: [
          'Branching fiction',
          'State',
          'Conditional paths',
          'Multiple endings',
          'Local export',
        ],
        limitations: [
          'No hosted matchmaking',
          'No account-backed multiplayer',
          'No managed distribution service',
        ],
      },
    },
  }),
  defineUseCase({
    slug: 'gamified-learning',
    icon: ucIcons.trophy,
    color: USE_CASE_COLORS.info,
    title: 'Scored learning',
    line: 'Use variables and outcome rules to make a learning Scenario respond to accumulated decisions.',
    prominence: 'standard',
    availability: starter(LOGIC_SAMPLE_SCENARIO_ID),
    detail: {
      lede: 'A scored Scenario can use number variables, actions, gated paths, and outcome rules to respond to the whole route. Cynario ships that logic without claiming a leaderboard, cohort system, gradebook, or managed course progression.',
      audience: {
        heading: 'For teams that want responsive practice',
        items: [
          audience(
            'L&D and training teams',
            'Use a transparent score or state-based ending when it helps explain the decisions being practiced.'
          ),
          audience(
            'Instructional designers',
            'Keep narrative, rules, feedback, and replay in the same Scenario graph.'
          ),
          audience(
            'Team leads running practice',
            'Offer a replayable exercise for discussion without promising a managed competition system.'
          ),
        ],
      },
      shapes: {
        heading: 'What scored learning can look like',
        intro:
          'The bundled logic starter demonstrates the shipped rules. The other cards are Scenario ideas, not additional files.',
        items: [
          shape(
            S.trophy,
            'Phishing Triage: The Monday Inbox',
            'Inspect a flagged email, make a scored decision, and reach an ending from the accumulated state.',
            starter(LOGIC_SAMPLE_SCENARIO_ID)
          ),
          shape(
            S.star,
            'Replay another route',
            'Run the same case again, choose different responses, and compare the changed ending.'
          ),
          shape(
            S.branch,
            'State-based endings',
            'Resolve to different debriefs from several decisions rather than the final click alone.'
          ),
        ],
      },
      fit: {
        eyebrow: 'Current product fit',
        heading: 'Scoring and outcomes that respond to the path',
        supports: [
          'Number variables',
          'Actions',
          'Gated paths',
          'Outcome rules',
          'Replay',
          'Verified logic starter',
        ],
        limitations: [
          'No leaderboard',
          'No cohort management',
          'No identity',
          'No gradebook',
          'No course progression',
        ],
      },
    },
  }),
];

export function getCase(slug: string): UseCase | undefined {
  return cases.find((useCase) => useCase.slug === slug);
}

export function getAvailabilityLabel(availability: Availability | UseCaseAvailability): string {
  return AVAILABILITY_LABELS[typeof availability === 'string' ? availability : availability.kind];
}

export function getStarterCoordinate(availability: Availability): StarterCoordinate | undefined {
  return availability.kind === 'playable-starter' ? availability.starter : undefined;
}
