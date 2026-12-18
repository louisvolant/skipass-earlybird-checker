// src/client/components/ErrorBoundary.tsx
import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Client ErrorBoundary caught exception:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-base-200 px-4">
          <div className="card max-w-md w-full bg-base-100 shadow-lg border border-base-300">
            <div className="card-body text-center space-y-3">
              <h2 className="text-lg font-bold text-error">Something went wrong</h2>
              <p className="text-xs opacity-75">
                {this.state.message || 'An unexpected application error occurred.'}
              </p>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => this.setState({ hasError: false, message: '' })}
              >
                Try Again
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
