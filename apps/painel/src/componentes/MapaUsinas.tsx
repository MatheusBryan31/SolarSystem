import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import * as f from '../formatos';
import type { UsinaNoMapa } from '../tipos';
import { statusDaUsina } from './statusUsina';

/*
 * O MAPA: Leaflet + leaflet.markercluster, usados direto (sem react-leaflet) num componente pequeno.
 * Este módulo é carregado sob demanda (React.lazy em PainelMapa), então só pesa quando a
 * Visão Geral realmente tem usinas para mostrar.
 *
 * Tiles: OpenStreetMap, sem chave de API. Mantenha a atribuição visível (condição de uso) e
 * lembre que o uso intenso exige outro provedor: https://operations.osmfoundation.org/policies/tiles/
 */
const TILES = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  atribuicao:
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
};

function linha(rotulo: string, valor: string) {
  const grupo = document.createElement('div');
  const termo = document.createElement('dt');
  termo.textContent = rotulo;
  const descricao = document.createElement('dd');
  descricao.textContent = valor;
  grupo.append(termo, descricao);
  return grupo;
}

// Cartão do marcador. Montado com a API do DOM (textContent), nunca com HTML em texto:
// nomes de usina e de cliente são dados digitados por pessoas.
function cartaoDaUsina(usina: UsinaNoMapa, ir: (caminho: string) => void) {
  const status = statusDaUsina(usina.status);
  const raiz = document.createElement('div');
  raiz.className = 'mapa-popup';
  const titulo = document.createElement('strong');
  titulo.textContent = usina.name;
  const situacao = document.createElement('span');
  situacao.className = `mapa-popup-status ${status.classe}`;
  situacao.textContent = status.rotulo;
  const detalhes = document.createElement('dl');
  if (usina.client) detalhes.append(linha('Cliente', usina.client.name));
  detalhes.append(
    linha('Local', [usina.city, usina.state].filter(Boolean).join(' / ') || 'Cidade não informada'),
    linha(
      'Potência instalada',
      usina.capacityKwp !== null ? f.capacidade(usina.capacityKwp) : 'Não informada',
    ),
  );
  const caminho = `/usinas/${usina.id}`;
  const link = document.createElement('a');
  link.href = caminho;
  link.className = 'botao';
  link.textContent = 'Ver detalhes';
  link.addEventListener('click', (evento) => {
    // Cliques com Ctrl/Cmd/Shift ou botão do meio continuam abrindo em outra aba.
    if (evento.defaultPrevented || evento.button !== 0 || evento.metaKey || evento.ctrlKey || evento.shiftKey)
      return;
    evento.preventDefault();
    ir(caminho);
  });
  raiz.append(titulo, situacao, detalhes, link);
  return raiz;
}

function criarMarcador(usina: UsinaNoMapa, ir: (caminho: string) => void) {
  const status = statusDaUsina(usina.status);
  const marcador = L.marker([usina.latitude, usina.longitude], {
    icon: L.divIcon({
      className: 'mapa-pino-caixa',
      html: `<span class="mapa-pino ${status.classe}" aria-hidden="true"></span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      popupAnchor: [0, -14],
    }),
    title: `${usina.name} (${status.rotulo})`,
    keyboard: true,
    riseOnHover: true,
  });
  marcador.bindPopup(() => cartaoDaUsina(usina, ir), { minWidth: 220, maxWidth: 300 });
  marcador.on('add', () =>
    marcador.getElement()?.setAttribute('aria-label', `${usina.name}, ${status.rotulo}. Ver informações`),
  );
  return marcador;
}

export default function MapaUsinas({ itens }: { itens: UsinaNoMapa[] }) {
  const navigate = useNavigate();
  const ir = useRef(navigate);
  ir.current = navigate;
  const caixa = useRef<HTMLDivElement>(null);
  const mapa = useRef<L.Map | null>(null);
  const grupo = useRef<L.MarkerClusterGroup | null>(null);
  const enquadrado = useRef(false);
  const posicoes = useRef<L.LatLngTuple[]>([]);

  // Os limites vêm das coordenadas dos dados, não do agrupador: com chunkedLoading ele adiciona os
  // marcadores aos poucos, e logo após addLayers() o getBounds() ainda estaria vazio.
  // O primeiro enquadramento é instantâneo (sem animar a partir da visão mundial).
  const enquadrar = (animar = true) => {
    if (!mapa.current || posicoes.current.length === 0) return;
    mapa.current.fitBounds(L.latLngBounds(posicoes.current), {
      padding: [40, 40],
      maxZoom: 15,
      animate: animar,
    });
  };

  // O mapa nasce uma vez e é destruído ao sair da tela.
  useEffect(() => {
    const elemento = caixa.current;
    if (!elemento) return;
    const reduzirMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const instancia = L.map(elemento, {
      center: [0, 0], // neutro: o enquadramento vem das usinas, não de uma região fixa
      zoom: 2,
      minZoom: 2,
      worldCopyJump: true,
      scrollWheelZoom: false, // a roda do mouse só dá zoom depois que o mapa recebe foco
      zoomAnimation: !reduzirMovimento,
      markerZoomAnimation: !reduzirMovimento,
    });
    L.tileLayer(TILES.url, { attribution: TILES.atribuicao, maxZoom: 19 }).addTo(instancia);
    instancia.on('focus', () => instancia.scrollWheelZoom.enable());
    instancia.on('blur', () => instancia.scrollWheelZoom.disable());
    const agrupador = L.markerClusterGroup({
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true, // usinas na mesma posição se abrem em leque no zoom máximo
      maxClusterRadius: 48,
      animate: !reduzirMovimento,
      chunkedLoading: true,
      iconCreateFunction: (cluster) => {
        const quantidade = cluster.getChildCount();
        const tamanho = quantidade >= 100 ? 'g' : quantidade >= 10 ? 'm' : 'p';
        return L.divIcon({
          className: `mapa-grupo mapa-grupo-${tamanho}`,
          html: `<span role="img" aria-label="${quantidade} usinas agrupadas">${quantidade}</span>`,
          iconSize: L.point(44, 44),
        });
      },
    });
    instancia.addLayer(agrupador);
    mapa.current = instancia;
    grupo.current = agrupador;
    // O contêiner muda de tamanho (menu, rotação do celular, janela): o Leaflet precisa saber.
    const observador = new ResizeObserver(() => instancia.invalidateSize());
    observador.observe(elemento);
    return () => {
      observador.disconnect();
      instancia.remove();
      mapa.current = null;
      grupo.current = null;
      enquadrado.current = false;
    };
  }, []);

  // Os marcadores acompanham os dados. O enquadramento automático acontece só na primeira vez,
  // para uma atualização em segundo plano não tirar o usuário de onde ele estava.
  useEffect(() => {
    const agrupador = grupo.current;
    if (!agrupador) return;
    posicoes.current = itens.map((usina) => [usina.latitude, usina.longitude]);
    agrupador.clearLayers();
    agrupador.addLayers(itens.map((usina) => criarMarcador(usina, (caminho) => ir.current(caminho))));
    if (!enquadrado.current && itens.length > 0) {
      enquadrar(false);
      enquadrado.current = true;
    }
  }, [itens]);

  return (
    <div className="mapa-moldura">
      <div ref={caixa} className="mapa-tela" role="region" aria-label="Mapa interativo das usinas" />
      <button type="button" className="mapa-enquadrar" onClick={() => enquadrar()}>
        Ver todas as usinas
      </button>
    </div>
  );
}
