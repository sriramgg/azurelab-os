// Keep the original names in saved state and CLI exercises, including older labs.
export function labLabel(value: string): string;
export function labLabel(value: string | undefined): string | undefined;
export function labLabel(value: string | undefined) {
  if (value === 'Azure Lab - Desarrollo') return 'Azure Lab - Development';
  if (value === 'Azure Lab - Producción') return 'Azure Lab - Production';
  if (value === 'Pago por uso (simulado)') return 'Pay as you go (simulated)';
  return value?.replace(/^Directorio de /, 'Directory of ');
}
