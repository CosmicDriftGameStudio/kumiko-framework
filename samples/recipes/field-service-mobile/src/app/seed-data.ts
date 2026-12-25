import { Qn } from "../constants.ts";

export type SeedWrite = (
  qn: string,
  payload: Record<string, unknown>,
) => Promise<{ readonly id: string }>;

const WORK_ORDER_CREATE_QN = "field-service:write:work-order:create";
const dayFromToday = (offset: number): string =>
  Temporal.Now.instant().toZonedDateTimeISO("UTC").toPlainDate().add({ days: offset }).toString();

type SeedOrder = {
  readonly number: string;
  readonly title: string;
  readonly customer: string;
  readonly address: string;
  readonly asset: string;
  readonly dayOffset: number;
  readonly status: "scheduled" | "in-progress" | "waiting-for-parts" | "done";
  readonly priority: "low" | "normal" | "high";
  readonly notes?: readonly { readonly text: string; readonly source: "write" | "voice" }[];
};

const SEED_ORDERS: readonly SeedOrder[] = [
  {
    number: "WO-2041",
    title: "Compressor lost pressure",
    customer: "Nordlicht Cold Storage",
    address: "Hafenweg 12, 20457 Hamburg",
    asset: "Compressor C-3",
    dayOffset: -3,
    status: "scheduled",
    priority: "high",
    notes: [
      { text: "Compressor trips on low pressure after about ten minutes.", source: "write" },
      { text: "Oil level is fine, suspecting the pressure switch.", source: "voice" },
    ],
  },
  {
    number: "WO-2044",
    title: "Quarterly boiler service",
    customer: "Bäckerei Sonnenkorn",
    address: "Mühlenstraße 8, 30159 Hannover",
    asset: "Boiler B-1",
    dayOffset: -1,
    status: "scheduled",
    priority: "normal",
  },
  {
    number: "WO-2046",
    title: "Replace the pump seal",
    customer: "Weidenhof Dairy",
    address: "Am Weidenhof 3, 24103 Kiel",
    asset: "Pump P-12",
    dayOffset: 0,
    status: "in-progress",
    priority: "normal",
    notes: [
      { text: "Old seal was worn through, shaft looks fine.", source: "write" },
      { text: "Pump runs quietly again after the first test.", source: "voice" },
    ],
  },
  {
    number: "WO-2047",
    title: "Heat exchanger inspection",
    customer: "Klinikum Elbblick",
    address: "Elbchaussee 40, 22605 Hamburg",
    asset: "Exchanger HX-2",
    dayOffset: 0,
    status: "scheduled",
    priority: "normal",
  },
  {
    number: "WO-2048",
    title: "Fan motor replacement",
    customer: "Lindenmarkt Logistics",
    address: "Gewerbering 21, 28217 Bremen",
    asset: "Fan F-7",
    dayOffset: 1,
    status: "scheduled",
    priority: "low",
  },
  {
    number: "WO-2039",
    title: "Replace the control valve",
    customer: "Salzwiese Brewery",
    address: "Brauhofallee 5, 23552 Lübeck",
    asset: "Valve V-21",
    dayOffset: 2,
    status: "waiting-for-parts",
    priority: "high",
    notes: [{ text: "Valve ordered, supplier promises delivery on Thursday.", source: "write" }],
  },
  {
    number: "WO-2035",
    title: "Annual safety check",
    customer: "Nordlicht Cold Storage",
    address: "Hafenweg 12, 20457 Hamburg",
    asset: "Ammonia sensor S-4",
    dayOffset: -5,
    status: "done",
    priority: "normal",
  },
  {
    number: "WO-2036",
    title: "Thermostat swap",
    customer: "Bäckerei Sonnenkorn",
    address: "Mühlenstraße 8, 30159 Hannover",
    asset: "Oven O-2",
    dayOffset: -2,
    status: "done",
    priority: "low",
  },
];

const GERMAN_SEED_TEXT: Readonly<Record<string, string>> = {
  "Compressor lost pressure": "Verdichter verliert Druck",
  "Quarterly boiler service": "Kesselwartung im Quartal",
  "Replace the pump seal": "Pumpendichtung tauschen",
  "Heat exchanger inspection": "Wärmetauscher prüfen",
  "Fan motor replacement": "Lüftermotor tauschen",
  "Replace the control valve": "Regelventil tauschen",
  "Annual safety check": "Jährliche Sicherheitsprüfung",
  "Thermostat swap": "Thermostat tauschen",
  "Nordlicht Cold Storage": "Nordlicht Kühlhaus",
  "Weidenhof Dairy": "Molkerei Weidenhof",
  "Lindenmarkt Logistics": "Lindenmarkt Logistik",
  "Salzwiese Brewery": "Brauerei Salzwiese",
  "Compressor C-3": "Verdichter C-3",
  "Boiler B-1": "Kessel B-1",
  "Pump P-12": "Pumpe P-12",
  "Exchanger HX-2": "Wärmetauscher HX-2",
  "Fan F-7": "Lüfter F-7",
  "Valve V-21": "Ventil V-21",
  "Ammonia sensor S-4": "Ammoniaksensor S-4",
  "Oven O-2": "Ofen O-2",
  "Compressor trips on low pressure after about ten minutes.":
    "Verdichter schaltet nach etwa zehn Minuten wegen Niederdruck ab.",
  "Oil level is fine, suspecting the pressure switch.":
    "Ölstand passt, Verdacht auf den Druckschalter.",
  "Old seal was worn through, shaft looks fine.":
    "Alte Dichtung war durchgescheuert, die Welle sieht gut aus.",
  "Pump runs quietly again after the first test.": "Pumpe läuft nach dem ersten Test wieder ruhig.",
  "Valve ordered, supplier promises delivery on Thursday.":
    "Ventil bestellt, Lieferant sagt Donnerstag zu.",
};

export async function seedFieldService(write: SeedWrite, german = false): Promise<void> {
  const text = (value: string): string => (german ? (GERMAN_SEED_TEXT[value] ?? value) : value);
  for (const order of SEED_ORDERS) {
    const { notes, dayOffset, ...fields } = order;
    const created = await write(WORK_ORDER_CREATE_QN, {
      ...fields,
      title: text(fields.title),
      customer: text(fields.customer),
      asset: text(fields.asset),
      scheduledDate: dayFromToday(dayOffset),
    });
    for (const note of notes ?? []) {
      await write(Qn.fieldNoteCreate, { ...note, text: text(note.text), workOrderId: created.id });
    }
  }
}
