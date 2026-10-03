import React from 'react';
import { render, screen } from '@testing-library/react';
import Login from './Login';
import { runtimeConfig } from '../config/environment';

jest.mock('antd', () => {
  const React = require('react');

  const Form = ({ children }: { children: React.ReactNode }) => <form>{children}</form>;
  Form.useForm = () => [{}];
  Form.Item = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;

  const Input = ({ prefix: _prefix, ...props }: Record<string, unknown>) => <input {...props} />;
  Input.Password = ({ prefix: _prefix, ...props }: Record<string, unknown>) => <input {...props} />;

  return {
    Form,
    Input,
    Button: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
    Card: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Space: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Alert: ({ message }: { message: React.ReactNode }) => <div>{message}</div>,
    Typography: {
      Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
      Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
      Link: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button type="button" onClick={onClick}>{children}</button>
      ),
    },
  };
});

jest.mock('@ant-design/icons', () => ({
  UserOutlined: () => <span />,
  LockOutlined: () => <span />,
}));

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    login: jest.fn(),
  }),
}));

describe('Login test credentials hint', () => {
  afterEach(() => { runtimeConfig.showTestCredentials = false; });

  it('hides test credentials by default', () => {
    runtimeConfig.showTestCredentials = false;

    render(<Login />);

    expect(screen.queryByText(/Тестовые учетные данные/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/admin123/i)).not.toBeInTheDocument();
  });

  it('shows test credentials only when explicitly enabled', () => {
    runtimeConfig.showTestCredentials = true;

    render(<Login />);

    expect(screen.getByText(/Тестовые учетные данные/i)).toBeInTheDocument();
    expect(screen.getByText(/Admin: admin \/ admin123/i)).toBeInTheDocument();
  });
});
