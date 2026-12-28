import { antesDaObrigatoriedade } from '@/lib/helpers/vigenciaTermo';

test.each([
  ['2026-12-27',true], ['2026-12-28',false], ['2026-12-29',false],
  ['2026-12-28T02:59:59.999Z',true], ['2026-12-28T03:00:00Z',false],
  ['2026-12-28 02:59:59',true], ['2026-12-28 03:00:00',false],
  [null,false], ['invalido',false],
] as const)('vigência fixa do termo em Fortaleza para %s', (data,dispensa) => {
  expect(antesDaObrigatoriedade(data)).toBe(dispensa);
});
