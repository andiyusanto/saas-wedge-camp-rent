import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAutoMatchFieldValue, resolveCustomerAddressUpdate } from '../customerFieldMerge';

test('resolveAutoMatchFieldValue: field kosong -> dipakai nilai tersimpan', () => {
  assert.equal(resolveAutoMatchFieldValue('', 'Jl. Merdeka'), 'Jl. Merdeka');
  assert.equal(resolveAutoMatchFieldValue('   ', 'Jl. Merdeka'), 'Jl. Merdeka');
  assert.equal(resolveAutoMatchFieldValue('', null), '');
});

test('resolveAutoMatchFieldValue: field sudah diketik staf -> TIDAK ditimpa', () => {
  assert.equal(resolveAutoMatchFieldValue('Jl. Baru', 'Jl. Merdeka'), 'Jl. Baru');
  assert.equal(resolveAutoMatchFieldValue('Jl. Baru', null), 'Jl. Baru');
  // spasi di ujung tetap dipertahankan APA ADANYA (hanya dipakai untuk
  // cek "sudah diisi atau belum", bukan dipangkas).
  assert.equal(resolveAutoMatchFieldValue('  Jl. Baru  ', null), '  Jl. Baru  ');
});

test('resolveCustomerAddressUpdate: ketikan kosong -> null (tidak pernah menghapus data lama)', () => {
  assert.equal(resolveCustomerAddressUpdate('', 'Jl. Merdeka'), null);
  assert.equal(resolveCustomerAddressUpdate('   ', 'Jl. Merdeka'), null);
  assert.equal(resolveCustomerAddressUpdate('', null), null);
});

test('resolveCustomerAddressUpdate: sama persis (setelah trim) dengan tersimpan -> null (tidak perlu nulis)', () => {
  assert.equal(resolveCustomerAddressUpdate('Jl. Merdeka', 'Jl. Merdeka'), null);
  assert.equal(resolveCustomerAddressUpdate('  Jl. Merdeka  ', 'Jl. Merdeka'), null);
  assert.equal(resolveCustomerAddressUpdate('Jl. Merdeka', '  Jl. Merdeka  '), null);
});

test('resolveCustomerAddressUpdate: berbeda dari tersimpan -> dikembalikan (trimmed)', () => {
  assert.equal(resolveCustomerAddressUpdate('Jl. Baru No. 5', 'Jl. Merdeka'), 'Jl. Baru No. 5');
  assert.equal(resolveCustomerAddressUpdate('  Jl. Baru No. 5  ', 'Jl. Merdeka'), 'Jl. Baru No. 5');
});

test('resolveCustomerAddressUpdate: mengisi yang sebelumnya kosong -> dikembalikan', () => {
  assert.equal(resolveCustomerAddressUpdate('Jl. Baru No. 5', null), 'Jl. Baru No. 5');
  assert.equal(resolveCustomerAddressUpdate('Jl. Baru No. 5', ''), 'Jl. Baru No. 5');
});
