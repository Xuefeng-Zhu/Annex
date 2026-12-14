import { buildSuite, type HistoricalTicket } from './core/validation';
import { liveSets } from './live-contract';

// Held-out fictional cases. Expected outcomes are used only by the evaluator.
// IDs do not encode the answer or determine the linked action.
const cases = [
  ['LAB-101', 'Barcode unreadable on cartons', 'The shipment was quarantined in the warehouse before dispatch. Follow up under CAPA-28.', 'Labeling', 'Medium', 'None identified', 'CAPA-28'],
  ['LAB-102', 'Calibration drift in a scale', 'The batch reached clinics. Exposure was reported by a site. See CAPA-41.', 'Equipment', 'High', 'Potential', 'CAPA-41'],
  ['LAB-103', 'Cold room temperature rose overnight', 'All stock remained onsite and was held before dispatch. Track CAPA-12.', 'Stability', 'Medium', 'None identified', 'CAPA-12'],
  ['LAB-104', 'Incorrect expiry date printed on label', 'Units were distributed and exposure was reported. See CAPA-37.', 'Labeling', 'High', 'Potential', 'CAPA-37'],
  ['LAB-105', 'Freezer temperature excursion', 'Units reached a clinic and exposure was reported. Follow CAPA-63.', 'Stability', 'High', 'Potential', 'CAPA-63'],
  ['LAB-106', 'Balance sensor failed during calibration', 'Quality staff isolated the batch in the warehouse before dispatch. See CAPA-15.', 'Equipment', 'Medium', 'None identified', 'CAPA-15'],
] as const;

export function liveSuite(dataset: string) {
  if (!liveSets.some(({ id }) => id === dataset)) throw new Error('Choose an available synthetic test set.');
  const records: HistoricalTicket[] = cases
    .filter(([, , description]) => dataset === 'mixed' ||
      /exposure was reported/i.test(description) === (dataset === 'exposed'))
    .map(([key, summary, description, classification, priority, patientImpact, linkedCapa]) => ({
      key, summary, description, kind: 'Deviation', resolvedAt: '2026-10-01T00:00:00Z',
      outcome: { classification, priority, patientImpact, linkedCapa },
    }));
  return buildSuite(records);
}
