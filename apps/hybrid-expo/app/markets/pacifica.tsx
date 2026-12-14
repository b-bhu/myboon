import { Redirect } from 'expo-router';

export default function PacificaExitRoute() {
  return <Redirect href={{ pathname: '/', params: { openApp: 'pacifica' } }} />;
}
