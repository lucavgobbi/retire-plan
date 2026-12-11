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
export {
  cppOasData,
  payrollCeilingsFor,
  payrollRatesFor,
  yampeFor,
  ympeFor,
  type CppOasData,
} from "./benefits/cppOasData";
export { gisAnnual, type GisIncomeSources } from "./benefits/gis";
export { oasForAge } from "./benefits/oas";
export {
  DEFAULT_RRIF_CONVERSION_AGE,
  MIN_RRIF_CONVERSION_AGE,
  isRrifYear,
  rrifFactor,
  rrifMinimum,
} from "./benefits/rrif";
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
