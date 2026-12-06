// node tests/logic.test.js
// Données = la Poule A de "Double Trouble Party 1.xlsx" ; le classement attendu est celui de la feuille d'origine.
const assert = require('assert');
const L = require('../js/logic.js');

const teams = [
  { name: 'Alley Oops !', tag: 'Oops' },
  { name: 'Hakuma Matatroll', tag: 'HM' },
  { name: 'Les Konnard', tag: 'Kon' },
  { name: 'Les Malchanceux', tag: 'SV' },
];

// Ronde, Équipe 1, Stars 1, Coins 1, Stars 2, Coins 2, Équipe 2, Vainqueur
const csv = `Ronde,"Équipe 1","Stars 1","Coins 1","Stars 2","Coins 2","Équipe 2",Vainqueur
1,Oops,9,82,10,138,HM,
1,Kon,8,41,8,94,SV,
2,Oops,2,131,7,174,SV,
2,HM,7,116,4,264,Kon,
3,Kon,2,380,2,20,Oops,
3,SV,8,48,10,66,HM,
4,Oops,,,,,Kon,
`;
const matches = L.buildMatches(L.toObjects(L.parseCSV(csv)));
assert.strictEqual(matches.length, 7);

// Égalité de stars -> coins ; Kon 8/41 vs SV 8/94 => SV
assert.strictEqual(matches[1].winner, 'SV');
// Kon 2/380 vs Oops 2/20 => Kon
assert.strictEqual(matches[4].winner, 'Kon');
assert.strictEqual(matches[6].status, 'pending');

const poule = matches.filter((m) => m.round !== 6);
const st = L.standings(teams, poule);
const view = st.map((r) => [r.team.tag, r.w, r.l, r.stars, r.coins]);
assert.deepStrictEqual(view, [
  ['HM', 3, 0, 6, -74],
  ['SV', 2, 1, 3, 78],
  ['Kon', 1, 2, -3, 455],
  ['Oops', 0, 3, -6, -459],
]);

// Ronde en cours : la 4 est la première avec un match à jouer
assert.strictEqual(L.currentRound(matches), 4);

// Egalité parfaite : pas de vainqueur tant que la colonne Vainqueur est vide
let tie = L.resolveMatch({ round: 1, t1: 'A', t2: 'B', s1: 5, s2: 5, c1: 100, c2: 100, override: '' });
assert.strictEqual(tie.status, 'tie');
tie = L.resolveMatch({ round: 1, t1: 'A', t2: 'B', s1: 5, s2: 5, c1: 100, c2: 100, override: ' b ' });
assert.strictEqual(tie.winner, 'B');
assert.strictEqual(tie.status, 'done');

// Tout est joué -> la dernière ronde reste affichée
const allDone = matches.filter((m) => m.status === 'done');
assert.strictEqual(L.currentRound(allDone), 3);
assert.strictEqual(L.currentRound([]), null);

// Avertissements
const w = L.warnings(teams, L.buildMatches(L.toObjects(L.parseCSV(
  'Ronde,Equipe 1,Stars 1,Coins 1,Stars 2,Coins 2,Equipe 2,Vainqueur\n1,Oops,1,1,1,1,HM,\n2,HM,,,,,Oops,\n3,ZZ,,,,,Kon,\n'))), 6);
assert.ok(w.some((x) => x.includes('égalité parfaite')));
assert.ok(w.some((x) => x.includes('en double')));
assert.ok(w.some((x) => x.includes('Tag inconnu')));

// CSV : guillemets, virgules et retours à la ligne
const r = L.parseCSV('a,"b,c","d ""e"""\r\n1,2,3\r\n');
assert.deepStrictEqual(r, [['a', 'b,c', 'd "e"'], ['1', '2', '3']]);

console.log('Tous les tests passent');
