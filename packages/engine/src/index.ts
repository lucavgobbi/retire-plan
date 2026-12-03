// RetirePlan simulation engine — pure TypeScript, zero runtime dependencies.
// The engine never touches DOM, network, or storage.
export * from "./types";
export { simulate } from "./simulate";
export { planWithdrawalPolicy, type PlannerOutput } from "./strategy/withdrawalPlanner";
export { buildDeterministicReturns } from "./returns/deterministic";
export { runMonteCarlo, type MonteCarloAnnualStat, type MonteCarloSummary } from "./returns/montecarlo";
export {
  buildHistoricalReturns,
  runHistorical,
  type HistoricalReturnObservation,
  type HistoricalSummary,
} from "./returns/historical";
export { HISTORICAL_DATASET, HISTORICAL_OBSERVATIONS } from "./returns/historicalDataset";
export { seededRandom } from "./returns/seededRandom";
export { loadTables, applyIndexation, type TaxYearTables } from "./tax/tables";
export { cppOasData, yampeFor, ympeFor, type CppOasData } from "./benefits/cppOasData";
export {
  cppClaimAgeFactor,
  estimateCpp,
  estimateCppAllAges,
  futureEarningsKind,
  type CppEarningsYear,
  type CppEstimate,
  type CppEstimateInput,
  type CppEstimateOptions,
} from "./benefits/cppEstimate";
export {
  estimateOas,
  oasRecoveryTaxFor,
  oasRecoveryThresholdFor,
  type OasEstimate,
  type OasEstimateInput,
} from "./benefits/oasEstimate";
