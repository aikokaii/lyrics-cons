import { hash } from './timeline';

export interface Motif {
  points: [number, number][];
  bright: number;
  closed?: boolean;
}

// Ikon menu dan intro saja, dalam viewBox 70 × 34.
const motifs: Record<string, Motif> = {
  'lagu-1': { points: [[4, 24], [14, 18], [25, 27], [39, 9], [54, 14], [66, 4]], bright: 3 },
  'lagu-2': { points: [[3, 9], [19, 26], [31, 7], [43, 20], [55, 13], [66, 24]], bright: 2 },
  'lagu-3': { points: [[4, 20], [19, 24], [28, 10], [44, 6], [53, 20], [66, 12]], bright: 4 },
  'lagu-4': { points: [[5, 26], [16, 6], [25, 15], [42, 11], [52, 25], [65, 19]], bright: 1 },
  'lagu-5': { points: [[3, 12], [17, 25], [26, 8], [40, 23], [54, 7], [66, 15]], bright: 2 },
  'lagu-6': { points: [[4, 15], [17, 5], [33, 13], [47, 5], [65, 14], [34, 29]], bright: 5, closed: true },
};

export function motifFor(id: string): Motif {
  if (Object.hasOwn(motifs, id)) return motifs[id];
  const seed = hash(id);
  return {
    points: Array.from({ length: 6 }, (_, i) => [5 + 12 * i, 6 + ((seed >>> (5 * i)) % 22)]),
    bright: 1 + (seed % 4),
  };
}

export function miniSky(motif: Motif): SVGSVGElement {
  const { points, bright, closed } = motif;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 70 34');
  svg.setAttribute('class', 'mini-sky');
  svg.setAttribute('aria-hidden', 'true');
  const path = closed ? [...points, points[0]] : points;
  const stars = points.map(([x, y], i) => {
    const main = i === bright;
    const center = main
      ? '<path d="M0 -6Q0 0 5.5 0Q0 0 0 6Q0 0 -5.5 0Q0 0 0 -6Z" fill="white"/>'
      : '<circle r="1.85"/>';
    return `<g transform="translate(${x} ${y})" fill="currentColor">
      <circle r="${main ? 8 : 4}" opacity=".085"/>
      <circle r="${main ? 5 : 3}" opacity=".16"/>
      ${center}
    </g>`;
  });
  svg.innerHTML = `<polyline points="${path.join(' ')}" fill="none" stroke="currentColor"
    stroke-width="1.1" stroke-opacity=".67"/>${stars.join('')}`;
  return svg;
}
