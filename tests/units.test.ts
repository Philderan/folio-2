// Pruebas unitarias del parser y de la normalización de conceptos. Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conceptKey, guessType, similarity } from '../shared/concepts';
import { parseAmount, parseStatement, balanceDifference, findCuits } from '../server/pdf/statement';
import { extractLines } from '../server/pdf/extract';
import { pampaPdf, litoralPdf, pampaMovements } from './fixtures';

test('conceptKey ignora fechas y referencias pero conserva CUIT y leyes', () => {
  assert.equal(conceptKey('TRANSF RECIBIDA 12/07 REF 00012352 DE LOPEZ HNS 30-70888999-1'), conceptKey('TRANSF RECIBIDA 03/08 REF 00099871 DE LOPEZ HNS 30-70888999-1'));
  assert.match(conceptKey('TRANSF DE LOPEZ 30708889991'), /CUIT30708889991/);
  assert.match(conceptKey('IMP LEY 25413 S/CRED'), /25413/);
  assert.notEqual(conceptKey('TRANSF DE GOMEZ 30715553331'), conceptKey('TRANSF DE LOPEZ 30708889991'));
});

test('guessType distingue genéricos de transferencias', () => {
  assert.equal(guessType('IMP LEY 25413 S/DEB', 'debit').id, 'impuesto_debitos');
  assert.equal(guessType('PERCEPCION IVA RG 2408', 'debit').id, 'percepcion_iva');
  assert.equal(guessType('SIRCREB REG REC', 'debit').id, 'sircreb');
  assert.equal(guessType('TRANSF RECIBIDA DE GOMEZ', 'credit').generic, false);
  assert.ok(similarity('TRANSF RECIBIDA GOMEZ', 'TRANSF RECIBIDA LOPEZ') > 0.4);
});

test('parseAmount entiende formato argentino y signos', () => {
  assert.equal(parseAmount('1.234.567,89'), 1234567.89);
  assert.equal(parseAmount('1.500,00-'), -1500);
  assert.equal(parseAmount('(250,10)'), -250.1);
  assert.equal(parseAmount('1,234.50', 'en'), 1234.5);
  assert.equal(parseAmount('12/07'), null);
  assert.deepEqual(findCuits('CUIT 30712345679 y 30-70555444-2'), ['30-71234567-9', '30-70555444-2']);
});

test('parser genérico: dos formatos de banco cierran saldo', async () => {
  for (const { buffer } of [pampaPdf(2026, 7, 1_250_000, pampaMovements(7, true)), litoralPdf(2026, 7, 80_000, pampaMovements(7))]) {
    const parsed = parseStatement(await extractLines(buffer));
    assert.equal(parsed.accounts.length, 1);
    const account = parsed.accounts[0];
    assert.ok(account.movements.length >= 10, `movimientos: ${account.movements.length}`);
    assert.equal(balanceDifference(account), 0);
    assert.equal(parsed.year, 2026);
    assert.ok(account.movements.every(m => (m.debit > 0) !== (m.credit > 0)));
  }
});
