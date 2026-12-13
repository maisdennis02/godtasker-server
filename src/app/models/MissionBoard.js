import Sequelize, { Model } from 'sequelize';

// A list of missions sent by link (see src/app/utils/missions.js). Not tied to
// any user: whoever has the token sees it, whoever has the owner token edits it.
class MissionBoard extends Model {
  static init(sequelize) {
    super.init(
      {
        token: Sequelize.STRING(32),
        owner_token_hash: Sequelize.STRING(64),
        sender_name: Sequelize.STRING(40),
        recipient_name: Sequelize.STRING(40),
        missions: Sequelize.JSONB,
        expires_at: Sequelize.DATE,
      },
      {
        sequelize,
        tableName: 'mission_boards',
      }
    );
    return this;
  }
}

export default MissionBoard;
