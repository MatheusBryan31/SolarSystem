import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../api';
import {
  Estado,
  Feedback,
  Paginacao,
  dataHora,
  Titulo,
  useDados,
  useCatalogoUsinas,
} from '../componentes/Dados';
import type { Pagina, Usina } from '../tipos';
import { Carregamento, useOperacao } from '../componentes/Carregamento';
interface Reading {
  id: string;
  measuredAt: string;
  powerKw: number | null;
  totalEnergyKwh: number | null;
  periodEnergyKwh: number | null;
  isSimulated: boolean;
  quality: string;
}
interface Bucket {
  bucket: string;
  peakPowerKw: number | null;
  observedPeriodEnergyKwh: number | null;
  samples: number;
  excludedPeriods: number;
  simulated: boolean;
}
export function Relatorios() {
  const [params] = useSearchParams();
  const [plant, setPlant] = useState(params.get('usina') ?? ''),
    [start, setStart] = useState(new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 16)),
    [end, setEnd] = useState(new Date().toISOString().slice(0, 16)),
    [period, setPeriod] = useState('history'),
    [zone, setZone] = useState('America/Sao_Paulo'),
    [source, setSource] = useState(''),
    [sim, setSim] = useState(false),
    [path, setPath] = useState<string | null>(null),
    [pagina, setPagina] = useState(1),
    [formError, setFormError] = useState('');
  const { ocupado: exportando, mensagem: processamentoExportacao, iniciar, finalizar } = useOperacao();
  const [aviso, setAviso] = useState('');
  const choices = useCatalogoUsinas(),
    selected = useDados<Usina>(plant ? `/plants/${plant}` : null);
  const sources = useDados<{ id: string; provider: string; state: string; linkedAt: string }[]>(
    plant ? `/plants/${plant}/measurements/sources` : null,
  );
  const result = useDados<Pagina<Reading> | { buckets: Bucket[] }>(
    path ? `${path}${period === 'history' ? `&pagina=${pagina}&porPagina=100` : ''}` : null,
  );
  useEffect(() => {
    if (result.data) setAviso('Relatório gerado.');
  }, [result.data]);
  function consultar(e: FormEvent) {
    e.preventDefault();
    if (result.loading) return;
    setFormError('');
    setAviso('');
    if (
      !Number.isFinite(new Date(start + 'Z').getTime()) ||
      !Number.isFinite(new Date(end + 'Z').getTime()) ||
      new Date(start + 'Z') >= new Date(end + 'Z')
    ) {
      setFormError('O fim deve ser posterior ao início.');
      return;
    }
    const sourceId = source || selected.data?.activeLink?.id || sources.data?.[0]?.id;
    if (period !== 'history' && !sourceId) {
      setFormError('Selecione uma fonte disponível para o relatório.');
      return;
    }
    const q = new URLSearchParams({
      from: new Date(start + 'Z').toISOString(),
      to: new Date(end + 'Z').toISOString(),
      includeSimulated: String(sim),
    });
    if (period !== 'history') {
      q.set('sourceLinkId', sourceId!);
      q.set('period', period);
      q.set('timeZone', zone);
    }
    setPagina(1);
    setPath(period === 'history' ? `/plants/${plant}/measurements?${q}` : `/plants/${plant}/reports?${q}`);
    result.reload();
  }
  const rows = result.data ? ('itens' in result.data ? result.data.itens : result.data.buckets) : [];
  async function baixar(formato: 'pdf' | 'csv') {
    if (!path) return;
    if (!iniciar(`Exportando relatório ${formato.toUpperCase()}...`)) return;
    setFormError('');
    setAviso('');
    try {
      const blob = await api<Blob>(path.replace('/reports?', `/reports/${formato}?`), { binario: true });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `solarsystem-${period}.${formato}`;
      link.click();
      setAviso('Download do relatório iniciado.');
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Não foi possível exportar');
    } finally {
      finalizar();
    }
  }
  function exportar() {
    const cells = rows.map((row) =>
      'measuredAt' in row
        ? [
            row.measuredAt,
            row.powerKw,
            row.totalEnergyKwh,
            row.periodEnergyKwh,
            row.quality,
            row.isSimulated ? 'SIMULADO' : 'NÃO SIMULADO',
          ]
        : [
            row.bucket,
            row.peakPowerKw,
            '',
            row.observedPeriodEnergyKwh,
            `Amostras: ${row.samples}; períodos excluídos: ${row.excludedPeriods}`,
            row.simulated ? 'SIMULADO' : 'NÃO SIMULADO',
          ],
    );
    const csv = [
      [
        'Instante/período',
        'Potência kW',
        'Acumulador kWh',
        'Energia período kWh',
        'Qualidade/cobertura',
        'Origem',
      ],
      ...cells,
    ]
      .map((line) =>
        line
          .map(
            (cell) =>
              `"${String(cell ?? '')
                .replace(/^[=+@-]/, "'$&")
                .replaceAll('"', '""')}"`,
          )
          .join(';'),
      )
      .join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'solarsystem-medicoes.csv';
    a.click();
    setAviso('Download da página em CSV iniciado.');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="catalogo-usinas">
      <Titulo titulo="Relatórios" />
      <section className="cartao">
        <form className="catalogo-form" onSubmit={consultar} aria-busy={result.loading}>
          <label>
            Usina
            <select
              required
              value={plant}
              onChange={(e) => {
                setPlant(e.target.value);
                setSource('');
                setPath(null);
              }}
            >
              <option value="">Selecione</option>
              {plant && !choices.data?.itens.some((p) => p.id === plant) && (
                <option value={plant}>Usina selecionada</option>
              )}
              {choices.data?.itens.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Início (UTC)
            <input
              type="datetime-local"
              required
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                setPath(null);
              }}
            />
          </label>
          <label>
            Fim exclusivo (UTC)
            <input
              type="datetime-local"
              required
              value={end}
              onChange={(e) => {
                setEnd(e.target.value);
                setPath(null);
              }}
            />
          </label>
          <label>
            Apresentação
            <select
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value);
                setPath(null);
              }}
            >
              {[
                ['history', 'Leituras'],
                ['day', 'Diário'],
                ['month', 'Mensal'],
                ['year', 'Anual'],
              ].map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {period !== 'history' && (
            <>
              <label>
                Fonte do relatório
                <select
                  value={source || selected.data?.activeLink?.id || sources.data?.[0]?.id || ''}
                  disabled={period === 'history' || sources.loading || !plant}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setPath(null);
                  }}
                >
                  {!sources.data?.length && <option value="">Sem fontes disponíveis</option>}
                  {sources.data?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.provider} · {item.state === 'ACTIVE' ? 'Atual' : 'Histórica'} ·{' '}
                      {dataHora(item.linkedAt)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Fuso da agregação
                <input
                  required={period !== 'history'}
                  disabled={period === 'history'}
                  value={zone}
                  onChange={(e) => {
                    setZone(e.target.value);
                    setPath(null);
                  }}
                />
              </label>
            </>
          )}
          <label className="catalogo-check">
            <input
              type="checkbox"
              checked={sim}
              onChange={(e) => {
                setSim(e.target.checked);
                setPath(null);
              }}
            />
            Incluir dados simulados (DEMO)
          </label>
          <button className="botao" disabled={!plant || selected.loading || result.loading}>
            {result.loading ? 'Consultando…' : 'Consultar relatório'}
          </button>
        </form>
        <details className="ajuda-consulta">
          <summary>Como interpretar as medições</summary>
          <p className="sutil">
            Não somamos potência ou acumuladores. Energia de período desconhecida aparece como —. Agregações
            representam períodos observados, sem garantia de cobertura completa. Máximo de 366 dias nas
            leituras e 3.660 dias nos relatórios agrupados. Instantes das leituras são exibidos no fuso do
            navegador; os filtros de início e fim são UTC.
          </p>
        </details>
      </section>
      {(choices.loading || selected.loading || sources.loading) && (
        <Carregamento mensagem="Carregando opções do relatório..." />
      )}
      <Estado {...choices} loading={false} />
      <Estado {...selected} loading={false} />
      <Estado {...sources} loading={false} />
      <Estado {...result} texto="Gerando relatório..." />
      {exportando && <Carregamento mensagem={processamentoExportacao} />}
      <Feedback erro={formError} aviso={aviso} />
      {!plant && (
        <p className="estado-vazio">Selecione uma usina e o intervalo para consultar as medições.</p>
      )}
      {result.data && (
        <section className="cartao">
          <header className="catalogo-heading">
            <h2>Resultado da consulta</h2>
            {period !== 'history' && (
              <div className="catalogo-actions">
                <button disabled={exportando} onClick={() => void baixar('csv')}>
                  Exportar relatório CSV
                </button>
                <button disabled={exportando} onClick={() => void baixar('pdf')}>
                  Exportar relatório PDF
                </button>
              </div>
            )}
            <button disabled={!rows.length} onClick={exportar}>
              Exportar página em CSV
            </button>
          </header>
          {'buckets' in result.data && result.data.buckets.length > 0 && (
            <figure className="grafico-relatorio">
              <figcaption>Pico observado por período (kW) · últimos 24 períodos disponíveis</figcaption>
              <svg
                viewBox="0 0 720 220"
                role="img"
                aria-label="Gráfico de pico de potência por período"
                style={{ width: '100%', height: 'auto' }}
              >
                <title>Picos observados, sem interpolação de períodos ausentes</title>
                {result.data.buckets.slice(-24).map((bucket, index, items) => {
                  const max = Math.max(1, ...items.map((item) => item.peakPowerKw ?? 0));
                  const width = 660 / items.length;
                  const height = bucket.peakPowerKw === null ? 0 : (150 * bucket.peakPowerKw) / max;
                  return (
                    <g key={bucket.bucket}>
                      <title>
                        {bucket.bucket}: {bucket.peakPowerKw ?? 'Sem leitura'} kW
                        {bucket.simulated ? ' (SIMULADO)' : ''}
                      </title>
                      {bucket.peakPowerKw !== null && (
                        <rect
                          x={30 + index * width}
                          y={170 - height}
                          width={Math.max(2, width - 6)}
                          height={Math.max(1, height)}
                          fill="#0878ed"
                        />
                      )}
                      <text x={30 + index * width} y={192} fontSize={items.length > 12 ? 7 : 10}>
                        {bucket.bucket}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <p className="sutil">
                Períodos ausentes não são preenchidos com zero. A tabela mantém os dados completos do recorte.
              </p>
            </figure>
          )}
          <div className="tabela-rolagem" role="region" aria-label="Medições do relatório" tabIndex={0}>
            <table>
              <caption>{rows.length} registros nesta página</caption>
              <thead>
                <tr>
                  <th scope="col">Instante/período</th>
                  <th scope="col">Potência (kW)</th>
                  <th scope="col">Acumulador (kWh)</th>
                  <th scope="col">Energia de período (kWh)</th>
                  <th scope="col">Qualidade</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {'measuredAt' in r ? (
                      <>
                        <td>{dataHora(r.measuredAt)}</td>
                        <td>{r.powerKw ?? '—'}</td>
                        <td>{r.totalEnergyKwh ?? '—'}</td>
                        <td>{r.periodEnergyKwh ?? '—'}</td>
                        <td>
                          {r.quality}
                          {r.isSimulated ? ' · SIMULADO' : ''}
                        </td>
                      </>
                    ) : (
                      <>
                        <td>{r.bucket}</td>
                        <td>{r.peakPowerKw ?? '—'}</td>
                        <td>Não somado</td>
                        <td>{r.observedPeriodEnergyKwh ?? '—'}</td>
                        <td>
                          {r.samples} amostras · {r.excludedPeriods} períodos excluídos · cobertura não
                          estabelecida{r.simulated ? ' · SIMULADO' : ''}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && <p>Sem medições no intervalo e filtros informados.</p>}
          {'itens' in result.data && (
            <div>
              <Paginacao pagina={pagina} total={result.data.total} tamanho={100} mudar={setPagina} />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
