import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logOperationError } from '../utils/errorLogger';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logOperationError('ui.errorBoundary', error, {
      componentStack: errorInfo.componentStack,
    });
  }

  handleReload = () => {
    try {
      window.location.reload();
    } catch (error: unknown) {
      logOperationError('ui.errorBoundaryReload', error);
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen bg-[#0B0E14] text-[#F1F5F9] flex items-center justify-center p-8">
          <div className="max-w-lg w-full rounded-2xl bg-[#141923] border border-white/10 p-8 space-y-4">
            <h1 className="text-2xl font-semibold text-white">CouchCast encountered an error</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              The error has been logged to the console. Reload the app to restore 10-foot playback.
            </p>
            <p className="text-xs font-mono text-rose-300 bg-[#0B0E14] border border-white/8 rounded-lg p-3 break-words">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="tv-focusable px-5 py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AEF] text-sm font-medium text-white"
            >
              Reload CouchCast
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
