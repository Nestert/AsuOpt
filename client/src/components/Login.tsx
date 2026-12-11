import React, { useState } from 'react';
import { Form, Input, Button, Card, Typography, Space, Alert } from 'antd';
import { UserOutlined, LockOutlined } from '@ant-design/icons';
import { useAuth } from '../contexts/AuthContext';
import { LoginRequest } from '../interfaces/User';

const { Title, Text } = Typography;

interface LoginProps {
  onSwitchToRegister?: () => void;
}

const Login: React.FC<LoginProps> = ({ onSwitchToRegister }) => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { login } = useAuth();

  const handleSubmit = async (values: LoginRequest) => {
    setLoading(true);
    setError(null);

    try {
      await login(values);
      // После успешного входа, контекст перенаправит пользователя
    } catch (error: any) {
      console.error('Ошибка входа:', error);
      const errorMessage = error.response?.data?.message || 'Ошибка входа. Проверьте учетные данные.';
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-form">
      <Card variant="borderless" styles={{ body: { padding: 0 } }}>
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <Title level={2} style={{ margin: 0 }}>
            Вход в систему
          </Title>

          {error && <Alert message={error} type="error" showIcon closable onClose={() => setError(null)} />}

          <Form form={form} layout="vertical" onFinish={handleSubmit} size="large">
            <Form.Item
              name="username"
              rules={[
                { required: true, message: 'Пожалуйста, введите имя пользователя' },
                { min: 3, message: 'Имя пользователя должно содержать минимум 3 символа' },
              ]}
            >
              <Input
                prefix={<UserOutlined />}
                aria-label="Имя пользователя"
                placeholder="Имя пользователя"
                autoComplete="username"
              />
            </Form.Item>

            <Form.Item
              name="password"
              rules={[
                { required: true, message: 'Пожалуйста, введите пароль' },
                { min: 6, message: 'Пароль должен содержать минимум 6 символов' },
              ]}
            >
              <Input.Password
                prefix={<LockOutlined />}
                aria-label="Пароль"
                placeholder="Пароль"
                autoComplete="current-password"
              />
            </Form.Item>

            <Form.Item>
              <Button type="primary" htmlType="submit" loading={loading} block size="large">
                Войти
              </Button>
            </Form.Item>
          </Form>

          {onSwitchToRegister && <div style={{ textAlign: 'center' }}>
            <Text type="secondary">
              Нет аккаунта?{' '}
              <Button type="link" onClick={onSwitchToRegister}>
                Зарегистрироваться
              </Button>
            </Text>
          </div>}
        </Space>
      </Card>
    </div>
  );
};

export default Login;
