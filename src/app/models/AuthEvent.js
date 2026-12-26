import Sequelize, { Model } from 'sequelize';

// One sign-in, sign-up or password-reset attempt, to answer "how many people
// got stuck at the door?". Deliberately anonymous.
class AuthEvent extends Model {
  static init(sequelize) {
    super.init(
      {
        method: Sequelize.STRING(24),
        status: Sequelize.INTEGER,
        client: Sequelize.STRING(16),
      },
      { sequelize, tableName: 'auth_events', updatedAt: false }
    );
    return this;
  }
}

export default AuthEvent;
