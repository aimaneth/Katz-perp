import React from 'react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex-1 flex items-center justify-center p-6 bg-[#07080b]">
          <div className="bitmae-card rounded-2xl p-6 max-w-md w-full space-y-3 text-center">
            <div className="text-sm font-bold text-white">Terminal View Recovery</div>
            <p className="text-xs text-zinc-400">{this.state.message}</p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                this.props.onReset?.();
              }}
              className="px-4 py-2 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-bold cursor-pointer hover:bg-white transition-colors"
            >
              Return to Trade Terminal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
