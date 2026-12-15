/** One description of a report, rendered both on screen and as PDF (src/lib/pdf.tsx). */
export type ReportColumn = { header: string; align?: "right"; width?: number };
export type ReportTable = { title?: string; columns: ReportColumn[]; rows: string[][]; total?: string[]; empty?: string };
export type ReportSpec = { title: string; subtitle: string; summary: [string, string][]; tables: ReportTable[]; fileName: string };
