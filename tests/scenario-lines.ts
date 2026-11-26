// Key lines and distractors, copied verbatim from CLAUDE.md "Scenarios".

export interface ScenarioLines {
  meetingId: string;
  keyLines: { speaker: string; text: string }[];
  distractor: { speaker: string; text: string };
}

export const SCENARIO_LINES: ScenarioLines[] = [
  {
    meetingId: "mtg_sales_ledgerline",
    keyLines: [
      { speaker: "Tom Alvarez", text: "Eighteen dollars a seat is more than we budgeted for this year." },
      { speaker: "Maya Chen", text: "If you commit to an annual plan, I can bring that down to fifteen." },
      { speaker: "Tom Alvarez", text: "Maybe. I'd have to run that by our CFO before I can say yes." },
      { speaker: "Tom Alvarez", text: "Does it integrate with NetSuite? That's a dealbreaker for us." },
      { speaker: "Maya Chen", text: "I believe it does, but let me confirm with our solutions team and get back to you." },
      { speaker: "Tom Alvarez", text: "Do you support SSO with Okta?" },
      { speaker: "Maya Chen", text: "Yes, SAML SSO with Okta is included on every plan." },
      { speaker: "Tom Alvarez", text: "We're also talking to Brightspend, so timing matters on our side." },
      { speaker: "Maya Chen", text: "I'll send over our security questionnaire by Thursday." },
      { speaker: "Tom Alvarez", text: "I'll get you our final seat count by Friday." },
      { speaker: "Maya Chen", text: "So we're agreed on a pilot with your finance team, twelve seats, starting in January." },
    ],
    distractor: { speaker: "Maya Chen", text: "Down the road, if you ever expand to the warehouse teams, we could talk volume pricing." },
  },
  {
    meetingId: "mtg_review_copperleaf",
    keyLines: [
      { speaker: "Priya Nair", text: "In the beta, new teams finished setup in eleven minutes instead of thirty-four." },
      { speaker: "Marcus Webb", text: "My concern is migrating existing workspaces. If this breaks their settings, that's a support nightmare." },
      { speaker: "Marcus Webb", text: "What's the rollback plan if activation drops?" },
      { speaker: "Priya Nair", text: "I don't have that written up yet." },
      { speaker: "Priya Nair", text: "I'll have a rollback plan doc to you by Tuesday." },
      { speaker: "Dana Ruiz", text: "I like it, but I want to see the activation numbers from the full beta before we commit Q1 headcount to it." },
      { speaker: "Dana Ruiz", text: "For now, let's expand the beta to twenty percent of new signups." },
      { speaker: "Priya Nair", text: "Could we get a designer for the next two sprints?" },
      { speaker: "Marcus Webb", text: "Let me check with the design lead and get back to you." },
      { speaker: "Dana Ruiz", text: "I'll loop in sales leadership so they know it's coming." },
    ],
    distractor: { speaker: "Marcus Webb", text: "Someday we really should rebuild the whole settings page." },
  },
  {
    meetingId: "mtg_interview_tidewater",
    keyLines: [
      { speaker: "Riley Tanaka", text: "I owned the billing migration from the first spec to the rollout." },
      { speaker: "Riley Tanaka", text: "We traced the duplicate charges to a retry that wasn't idempotent." },
      { speaker: "Riley Tanaka", text: "I sat with our support lead every Friday to go through tickets." },
      { speaker: "Riley Tanaka", text: "What does on-call look like for this team?" },
      { speaker: "Sam Okafor", text: "One week in six, and there's always a secondary on the rotation." },
      { speaker: "Riley Tanaka", text: "Do you sponsor visas for this role?" },
      { speaker: "Sam Okafor", text: "I'm honestly not sure. I'll check with recruiting and get back to you." },
      { speaker: "Riley Tanaka", text: "I'm a little worried about how much context-switching there is between projects." },
      { speaker: "Sam Okafor", text: "Fair question. Most people stay on one project for a full quarter." },
      { speaker: "Sam Okafor", text: "You'll hear from us about next steps by Wednesday." },
      { speaker: "Riley Tanaka", text: "I'll send you the link to the open-source repo I mentioned." },
    ],
    distractor: { speaker: "Riley Tanaka", text: "Um, I think, I'm not totally sure, but I'd probably start by reading the error logs?" },
  },
];
