import DataExportClient from "./DataExportClient";

export const metadata = {
  title: "Data Export | Identity Center",
  description: "Export your account data (GDPR).",
};

export default function DataExportPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        eyebrow="Account"
        title="Data export"
        description="Download a copy of your personal data in machine-readable JSON format."
      />
      <Card>
        <CardContent className="pt-4">
          <DataExportClient />
        </CardContent>
      </Card>
    </div>
  );
}
