import Dashboard from "../../ui/dashboard";

export default async function PairPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Dashboard pairId={id} />;
}
