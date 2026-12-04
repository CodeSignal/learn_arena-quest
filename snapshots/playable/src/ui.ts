import { Color, Font, FontUnit, ScreenElement, Text, vec, type Vector } from 'excalibur';

export function createText(text: string, size: number, color = Color.White): Text {
  return new Text({
    text,
    font: new Font({ family: 'system-ui, sans-serif', size, unit: FontUnit.Px, bold: true, color }),
  });
}

/**
 * A piece of text fixed to the screen. A ScreenElement is positioned in screen
 * coordinates, so it stays put even when a camera moves the world.
 */
export function screenText(
  text: Text,
  x: number,
  y: number,
  anchor: Vector = vec(0.5, 0.5),
): ScreenElement {
  const element = new ScreenElement({ pos: vec(x, y), anchor, z: 10 });
  element.graphics.use(text);
  return element;
}
