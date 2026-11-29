import test from 'node:test';
import assert from 'node:assert/strict';
import { Credential, modelRegistry } from '../src/models/index.js';

test('Mongoose models do not declare duplicate index key patterns', () => {
  for (const [database, models] of Object.entries(modelRegistry)) {
    for (const [modelName, Model] of Object.entries(models)) {
      const indexes = Model.schema.indexes();
      const keyPatterns = indexes.map(([key]) => JSON.stringify(key));
      assert.equal(new Set(keyPatterns).size, keyPatterns.length, `${database}.${modelName} has duplicate index key patterns`);
    }
  }
});

test('Credential.googleSubject has one unique sparse index and remains excluded from query results', () => {
  const googleSubjectIndexes = Credential.schema.indexes().filter(([key]) => key.googleSubject === 1);

  assert.equal(googleSubjectIndexes.length, 1);
  assert.equal(googleSubjectIndexes[0][1].unique, true);
  assert.equal(googleSubjectIndexes[0][1].sparse, true);
  assert.equal(Credential.schema.path('googleSubject').options.select, false);
  assert.equal(Credential.schema.path('googleSubject').options.sparse, undefined);
});
