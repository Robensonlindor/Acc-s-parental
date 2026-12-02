import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'mobile/**/*', 'android-native/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
