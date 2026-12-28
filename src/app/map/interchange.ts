import { THEME, ringOf } from '@core/layout/export.ts';
import type { Map as MLMap } from 'maplibre-gl';
import type { FC } from './geodata.ts';

/** A diagram capsule across the local track, drawn once per ordered palette. */
export function interchangeIcons(map: MLMap, dots: FC, dark: boolean) {
  const theme = dark ? THEME.dark : THEME.light;
  for (const f of dots.features) {
    const props = f.properties!;
    if (!props.label || !props.palette || props.palette.length < 2) continue;
    const colors: string[] = props.palette;
    const id = 'capsule-' + colors.join('-');
    props.icon = id;
    if (map.hasImage(id)) continue;
    const canvas = document.createElement('canvas');
    const width = Math.min(36, 18 + colors.length * 3), height = 15;
    canvas.width = width * 4;
    canvas.height = height * 4;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(4,4);
    function pill(inset: number) {
      ctx.beginPath();
      ctx.roundRect(inset,inset,width-2*inset,height-2*inset,height/2-inset);
    }
    pill(0);
    ctx.fillStyle = theme.stop;
    ctx.fill();
    pill(.75);
    ctx.fillStyle = theme.ring;
    ctx.fill();
    const inset = .75 + ringOf({kind:'interchange'});
    pill(inset);
    ctx.clip();
    // Snap shared edges to the same physical pixel to avoid antialias seams.
    const edge = (i: number) => Math.round(4*(inset+(width-2*inset)*i/colors.length))/4;
    colors.forEach((color,i) => {
      ctx.fillStyle = color;
      ctx.fillRect(edge(i),0,edge(i+1)-edge(i),height);
    });
    map.addImage(id,ctx.getImageData(0,0,canvas.width,canvas.height),{pixelRatio:4});
  }
}
