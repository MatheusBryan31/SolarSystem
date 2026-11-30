// A marca: "Solar" branco + "System" verde, como no front do Atos.
// `compacto` mostra só as iniciais (menu lateral recolhido), mantendo o nome para leitores de tela.
export function Logo({ tamanho = 24, compacto = false }: { tamanho?: number; compacto?: boolean }) {
  if (compacto) {
    return (
      <span className="logo" style={{ fontSize: tamanho }} role="img" aria-label="SolarSystem">
        S<b>S</b>
      </span>
    );
  }
  return (
    <span className="logo" style={{ fontSize: tamanho }}>
      Solar<b>System</b>
    </span>
  );
}
