// Four columns, five rows. The masked portrait belongs to the local player.
export function Portrait({ id, className }: { id: string; className: string }) {
  const slot = id === 'human' ? 19 : Number(id.slice(3)) - 1;
  const x = (slot % 4) * 100 / 3;
  const y = Math.floor(slot / 4) * 25;
  return <span aria-hidden="true" className={className + ' portrait'} style={{ backgroundPosition: x + '% ' + y + '%' }} />;
}
