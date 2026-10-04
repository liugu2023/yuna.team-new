export type OncallActionId = "scale" | "clean" | "cool" | "repair" | "backup" | "limit";
export type OncallScenarioId = "welcome" | "live" | "archive";
export type OncallDifficulty = "normal" | "hard";

export interface OncallGameOptions {
  scenario?: OncallScenarioId;
  difficulty?: OncallDifficulty;
}

export interface OncallScenario {
  id: OncallScenarioId;
  name: string;
  description: string;
}

export interface OncallAction {
  id: OncallActionId;
  key: string;
  label: string;
  cost: number;
  description: string;
}

export interface OncallEvent {
  id: string;
  kind: "quiet" | "traffic" | "heat" | "disk" | "fault" | "corruption";
  title: string;
  description: string;
  demand: number;
  heat: number;
  disk: number;
  capacityPenalty: number;
  threat: number;
  coolingFactor: number;
}

export interface OncallDamage {
  overload: number;
  heat: number;
  disk: number;
  incident: number;
}

export interface OncallForecast {
  demand: number;
  capacity: number;
  served: number;
  heat: number;
  disk: number;
  damage: number;
  backupUsed: boolean;
  damages: OncallDamage;
  income: number;
  upkeep: number;
  budgetAfter: number;
  unpaid: number;
  healthAfter: number;
  incidentResolved: boolean;
}

export interface OncallRound extends OncallForecast {
  round: number;
  title: string;
  health: number;
  summary: string;
  actions: OncallActionId[];
  cost: number;
  budget: number;
  healthBefore: number;
}

export interface OncallState {
  seed: string;
  scenario: OncallScenarioId;
  difficulty: OncallDifficulty;
  round: number;
  totalRounds: number;
  status: "playing" | "won" | "lost";
  health: number;
  budget: number;
  servers: number;
  heat: number;
  disk: number;
  backup: boolean;
  limited: boolean;
  actionsLeft: number;
  event: OncallEvent;
  events: OncallEvent[];
  history: OncallRound[];
  totalDemand: number;
  totalServed: number;
  score: number;
  message: string;
  incidentHandled: boolean;
  turnActions: OncallActionId[];
  turnSpent: number;
}

export interface OncallScoreBreakdown {
  service: number;
  survival: number;
  health: number;
  economy: number;
  incidents: number;
  total: number;
}

export interface OncallReport {
  grade: string;
  title: string;
  badges: string[];
  completion: number;
  damages: OncallDamage;
  scoreBreakdown: OncallScoreBreakdown;
  summary: string;
}

export interface OncallResult {
  won: boolean;
  score: number;
  completedRounds: number;
  totalDemand: number;
  totalServed: number;
  health: number;
  budget: number;
}

export interface OncallView {
  help?: boolean;
  helpPage?: number;
  color?: boolean;
  selectedAction?: OncallActionId;
  review?: boolean;
  reviewIndex?: number;
  pendingRestart?: "same" | "new";
  notice?: string;
  best?: OncallResult;
  last?: OncallResult;
  newBest?: boolean;
  recordStatus?: string;
}
