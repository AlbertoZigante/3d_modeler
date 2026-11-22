import { toRawPayload } from '../src/api/payload.js';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : (fail++, console.error('FAIL', name)); };

const node = {
  id: 'p1', name: 'Left', pieceCode: 'B1-L', width: 400, height: 700, thickness: 18,
  material: 'Melamine White 18mm', groupId: 'g1', isBoxPanel: true, hidden: false,
  position: { x: 1, y: 2, z: 3 }, resolvedWidth: 1, relations: [{ kind: 'joint' }], joints: [{ id: 'evil' }],
  constraints: [{ id: 'c1', type: 'spansBetween', field: 'width' }],
};
const [out] = toRawPayload([node]);

check('keeps the fields the server needs', out.id === 'p1' && out.width === 400 && out.pieceCode === 'B1-L' && out.hidden === false);
check('keeps constraints (the server resolves them)', Array.isArray(out.constraints) && out.constraints.length === 1);
check('drops resolved / UI-only fields', !('position' in out) && !('resolvedWidth' in out) && !('relations' in out) && !('joints' in out));
check('empty design -> empty payload', toRawPayload([]).length === 0);
check('undefined fields are not sent', !('rotation' in out));

console.log(`payload.test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
