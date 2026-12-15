// Loaded on demand (react-pdf is large): `const { downloadPdf } = await import("@/lib/pdf")`.
import { Document, Page, StyleSheet, Text, View, pdf } from "@react-pdf/renderer";
import type { Styles } from "@react-pdf/renderer";

type Style = Styles[string];
import type { ReportSpec, ReportTable } from "./reportSpec";

const ink = "#1c1f1e";
const muted = "#6b716f";
const line = "#e3e5e3";
const accent = "#0f6b63";

const s = StyleSheet.create({
  page: { padding: 32, paddingBottom: 44, fontSize: 8.5, fontFamily: "Helvetica", color: ink },
  brand: { fontSize: 9, color: accent, fontFamily: "Helvetica-Bold", letterSpacing: 0.5 },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold", marginTop: 4 },
  subtitle: { color: muted, marginTop: 2, marginBottom: 12 },
  summary: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 14 },
  stat: { border: `1 solid ${line}`, borderRadius: 4, padding: 6, minWidth: 110 },
  statLabel: { color: muted, fontSize: 7.5 },
  statValue: { fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 2 },
  tableTitle: { fontSize: 10.5, fontFamily: "Helvetica-Bold", marginBottom: 4, marginTop: 6 },
  tr: { flexDirection: "row", borderBottom: `0.5 solid ${line}`, paddingVertical: 3.5 },
  th: { flexDirection: "row", borderBottom: `1 solid ${ink}`, paddingBottom: 3.5 },
  thText: { fontFamily: "Helvetica-Bold", fontSize: 7.5, color: muted, textTransform: "uppercase" },
  total: { flexDirection: "row", borderTop: `1 solid ${ink}`, paddingVertical: 4, fontFamily: "Helvetica-Bold" },
  cell: { paddingHorizontal: 3 },
  empty: { color: muted, paddingVertical: 8 },
  footer: { position: "absolute", bottom: 20, left: 32, right: 32, flexDirection: "row", justifyContent: "space-between", color: muted, fontSize: 7.5 },
});

function Table({ t }: { t: ReportTable }) {
  const widths = t.columns.map((c) => c.width ?? 1);
  const cell = (i: number): Style[] => [s.cell, { flex: widths[i], textAlign: t.columns[i].align ?? "left" }];
  return (
    <View style={{ marginBottom: 12 }}>
      {t.title && <Text style={s.tableTitle}>{t.title}</Text>}
      <View style={s.th} fixed>
        {t.columns.map((c, i) => <Text key={i} style={[...cell(i), s.thText]}>{c.header}</Text>)}
      </View>
      {t.rows.length === 0 && <Text style={s.empty}>{t.empty ?? "No records."}</Text>}
      {t.rows.map((r, ri) => (
        <View key={ri} style={s.tr} wrap={false}>
          {r.map((v, i) => <Text key={i} style={cell(i)}>{v}</Text>)}
        </View>
      ))}
      {t.total && (
        <View style={s.total} wrap={false}>
          {t.total.map((v, i) => <Text key={i} style={cell(i)}>{v}</Text>)}
        </View>
      )}
    </View>
  );
}

function ReportDoc({ spec, generated }: { spec: ReportSpec; generated: string }) {
  const wide = spec.tables.some((t) => t.columns.length > 7);
  return (
    <Document title={spec.title} author="Hateem Fabrics">
      <Page size="A4" orientation={wide ? "landscape" : "portrait"} style={s.page}>
        <Text style={s.brand}>HATEEM FABRICS</Text>
        <Text style={s.title}>{spec.title}</Text>
        <Text style={s.subtitle}>{spec.subtitle}</Text>
        {spec.summary.length > 0 && (
          <View style={s.summary}>
            {spec.summary.map(([k, v]) => (
              <View key={k} style={s.stat}><Text style={s.statLabel}>{k}</Text><Text style={s.statValue}>{v}</Text></View>
            ))}
          </View>
        )}
        {spec.tables.map((t, i) => <Table key={i} t={t} />)}
        <View style={s.footer} fixed>
          <Text>Generated {generated}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export function renderPdf(spec: ReportSpec): Promise<Blob> {
  const generated = new Date().toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" });
  return pdf(<ReportDoc spec={spec} generated={generated} />).toBlob();
}

export async function downloadPdf(spec: ReportSpec) {
  const blob = await renderPdf(spec);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${spec.fileName}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
