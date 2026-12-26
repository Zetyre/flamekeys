/**
 * Four animated flames by Cristian Marrero (Holomorph), free to open, change and render. Each one is an 8-beat loop at
 * 120 BPM. They draw with the built-in transforms, so they move before Chaotica is connected.
 */
import allflame from '../../examples/allflame.flamekeys?raw';
import borehole from '../../examples/borehole.flamekeys?raw';
import faultline from '../../examples/faultline.flamekeys?raw';
import iris from '../../examples/iris.flamekeys?raw';

export const GALLERY: { name: string; text: string }[] = [
  { name: 'Iris', text: iris },
  { name: 'Borehole', text: borehole },
  { name: 'Faultline', text: faultline },
  { name: 'Allflame', text: allflame },
];
