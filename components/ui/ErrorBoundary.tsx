'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  resetKey?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/**
 * ErrorBoundary — captura erros de renderização nos componentes filhos.
 * Exibe uma UI de fallback ao invés de crashar toda a aplicação.
 */
export default class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  componentDidUpdate(prev: ErrorBoundaryProps) {
    if (this.state.hasError && this.props.resetKey !== prev.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="p-6 text-center" role="alert">
          <div className="inline-flex flex-col items-center gap-3 max-w-md mx-auto">
            <AlertTriangle className="w-12 h-12 text-warning-500" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-foreground">Algo deu errado</h2>
            <p className="text-sm text-muted-foreground">
              Não foi possível exibir esta tela. Tente novamente ou abra outra opção no menu.
            </p>
              <button
                onClick={() => this.setState({ hasError: false, error: null })}
                className="inline-flex items-center justify-center font-medium rounded-lg px-4 py-2 text-sm bg-primary text-primary-foreground hover:bg-primary/95 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring"
              >
              Tentar novamente
            </button>
            <button type="button" onClick={() => window.location.reload()} className="text-sm underline">
              Recarregar página
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
